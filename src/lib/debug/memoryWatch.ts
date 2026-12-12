import {MOUNT_CLASS_TO} from '@config/debug';
import Modes from '@config/modes';
import createDownloadAnchor from '@helpers/dom/createDownloadAnchor';
import {readStoredJSON} from '@helpers/storedChoice';
import {LogTypes} from '@lib/logger';
import type {MemoryEvent} from './memoryStats';
import type {LogEntry} from './logsBuffer';
import memoryReport, {MemoryMetrics} from './memoryReport';

const CONFIG_KEY = 'memory_watch';
const LOG_KEY = 'memory_watch_log';
const EVENTS_KEY = 'memory_watch_events';
const MAX_EVENTS = 200;
const DEFAULT_INTERVAL_MINUTES = 15;
// Trim by size, not sample count: the app's own state shares localStorage and must not fail to write because of this
// At this cap, the columnar log holds roughly 500 samples with every isolate reporting.
const MAX_BYTES = 256 * 1024;
const MIN_SAMPLE_GAP = 30 * 1000;
const FLAG_FIRST_SAMPLE_DELAY = 60 * 1000;

type WatchConfig = {intervalMinutes: number, startedAt: number};
type WatchSample = {t: number, m: MemoryMetrics};
// Columnar; `keys` only grows, so a short row was taken before that key existed
type WatchLog = {v: 1, keys: string[], rows: number[][]};

let interval: number;
let firstSampleTimeout: number;
let lastSampleAt = 0;
let sampling = false;

// Raw localStorage on purpose, not @lib/localStorage: that one is schema-typed, goes through the passcode layer and disables itself on the first error
function readRaw(): WatchLog {
  const log = readStoredJSON<WatchLog>(LOG_KEY);
  return log?.v === 1 && Array.isArray(log.keys) && Array.isArray(log.rows) ? log : {v: 1, keys: [], rows: []};
}

function readLog(): WatchSample[] {
  const {keys, rows} = readRaw();
  return rows.map((row) => {
    const m: MemoryMetrics = {};
    // a value missing from a short row is absent, not zero
    keys.forEach((key, index) => {
      const value = row[index + 1];
      if(value !== undefined && value !== null) m[key] = value;
    });
    return {t: row[0], m};
  });
}

// A quota failure must not be silent: a watch that stopped recording looks like a tab that stopped growing
function writeLog(log: WatchLog) {
  let payload = JSON.stringify(log);
  while(payload.length > MAX_BYTES && log.rows.length > 1) {
    log.rows.splice(0, Math.max(1, Math.ceil(log.rows.length / 10)));
    payload = JSON.stringify(log);
  }

  try {
    localStorage.setItem(LOG_KEY, payload);
    return true;
  } catch(e) {
    try {
      log.rows.splice(0, Math.ceil(log.rows.length / 2));
      localStorage.setItem(LOG_KEY, JSON.stringify(log));
      return true;
    } catch(e2) {
      console.error('[memoryWatch] cannot persist samples, stopping the watch', e2);
      stopMemoryWatch();
      return false;
    }
  }
}

function readContext(): MemoryMetrics {
  const peerId = (MOUNT_CLASS_TO as any).appImManager?.chat?.peerId;
  return {
    'ctx.document': Math.round(performance.timeOrigin / 1000),
    'ctx.visible': document.visibilityState === 'visible' ? 1 : 0,
    'ctx.chat': !peerId ? 0 : peerId > 0 ? 1 : 2,
    'ctx.popups': document.querySelectorAll('.popup.active').length,
    'ctx.emojiPanel': document.querySelector('.emoji-dropdown.active') ? 1 : 0
  };
}

function readEvents(): MemoryEvent[] {
  const events = readStoredJSON<MemoryEvent[]>(EVENTS_KEY);
  return Array.isArray(events) ? events : [];
}

function saveEvents(events: MemoryEvent[]) {
  if(!events?.length) {
    return;
  }

  const saved = readEvents();
  const seen = new Set(saved.map(({t, thread, name}) => `${t}|${thread}|${name}`));
  const fresh = events.filter(({t, thread, name}) => !seen.has(`${t}|${thread}|${name}`));
  if(!fresh.length) {
    return;
  }

  try {
    localStorage.setItem(EVENTS_KEY, JSON.stringify(saved.concat(fresh).slice(-MAX_EVENTS)));
  } catch(e) {
    console.error('[memoryWatch] cannot persist records', e);
  }
}

async function sample(reason: string) {
  if(sampling) return;
  sampling = true;
  try {
    const report = await memoryReport({quiet: true});
    const metrics = {...report.metrics, ...readContext()};
    saveEvents(report.events);
    const log = readRaw();
    for(const key in metrics) {
      if(!log.keys.includes(key)) log.keys.push(key);
    }

    const row: number[] = [Date.now()];
    // null for a metric without a value: readLog drops it, so a silent thread reads as a gap, not a zero
    log.keys.forEach((key) => row.push(metrics[key] ?? null));
    log.rows.push(row);

    lastSampleAt = Date.now();
    writeLog(log);
  } catch(e) {
    console.error('[memoryWatch] sample failed', reason, e);
  } finally {
    sampling = false;
  }
}

// Background tabs can throttle or freeze the timer. Visibility samples give readings on either side of the gap.
function onVisibilityChange() {
  if(Date.now() - lastSampleAt < MIN_SAMPLE_GAP) return;
  sample('visibilitychange');
}

export function startMemoryWatch(intervalMinutes = DEFAULT_INTERVAL_MINUTES, byFlag?: boolean) {
  stopTimer();

  if(!byFlag) {
    const previous = readStoredJSON<WatchConfig>(CONFIG_KEY);
    const config: WatchConfig = {intervalMinutes, startedAt: previous?.startedAt || Date.now()};
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
    } catch(e) {
      console.error('[memoryWatch] cannot persist the config - the watch will not survive a reload', e);
    }
  }

  interval = window.setInterval(() => sample('interval'), intervalMinutes * 60 * 1000);
  document.addEventListener('visibilitychange', onVisibilityChange);
  if(byFlag) {
    firstSampleTimeout = window.setTimeout(() => sample('start'), FLAG_FIRST_SAMPLE_DELAY);
    return;
  }

  sample('start');
  console.log(
    `[memoryWatch] sampling every ${intervalMinutes} min into localStorage['${LOG_KEY}']. ` +
    'It survives a reload and a renderer crash. memoryWatchSummary() to read it.'
  );
}

function stopTimer() {
  if(interval) {
    clearInterval(interval);
    interval = undefined;
  }

  clearTimeout(firstSampleTimeout);
  firstSampleTimeout = undefined;

  document.removeEventListener('visibilitychange', onVisibilityChange);
}

export function stopMemoryWatch() {
  stopTimer();
  try {
    localStorage.removeItem(CONFIG_KEY);
  } catch(e) {}
  console.log('[memoryWatch] stopped. The samples are kept - clearMemoryWatch() to drop them.');
}

export function isMemoryWatchOn() {
  return !!interval;
}

function summary() {
  const log = readLog();
  if(log.length < 2) {
    console.warn('[memoryWatch] not enough samples yet:', log.length);
    return log;
  }

  const first = log[0], last = log[log.length - 1];
  const rows: Record<string, any> = {};
  const keys = new Set([...Object.keys(first.m || {}), ...Object.keys(last.m || {})].filter((key) => !key.startsWith('ctx.')));
  const growth: [string, number][] = [];
  for(const key of keys) {
    const from = first.m?.[key] ?? 0;
    const to = last.m?.[key] ?? 0;
    let peak = 0;
    for(const entry of log) peak = Math.max(peak, entry.m?.[key] ?? 0);
    growth.push([key, to - from]);
    rows[key] = {from, to, delta: to - from, peak};
  }

  growth.sort((a, b) => b[1] - a[1]);
  const ordered: Record<string, any> = {};
  for(const [key] of growth) ordered[key] = rows[key];

  const hours = (last.t - first.t) / 3600000;
  console.log(
    `[memoryWatch] ${log.length} samples over ${hours.toFixed(1)} h ` +
    `(${new Date(first.t).toLocaleString()} -> ${new Date(last.t).toLocaleString()}), biggest growth first:`
  );
  console.table(ordered);

  const events = readEvents();
  if(events.length) {
    console.log('[memoryWatch] records the threads set, with what they held at that moment:');
    console.table(events.map(({t, thread, name, value, details}) => ({at: new Date(t).toLocaleString(), thread, name, value, ...details})));
  }

  return ordered;
}

async function download(filename?: string) {
  const log = readLog();
  // dynamic, like mountLogExport: exportLogs statically imports apiManagerProxy, which a worker bundle must not reach
  const {buildExportMeta} = await import('./exportLogs');
  const events = readEvents();
  const meta = buildExportMeta(log.length, {watch: readStoredJSON<WatchConfig>(CONFIG_KEY) ?? undefined, events: events.length});

  const lines = log.map((entry) => JSON.stringify(entry))
  .concat(events.map((event) => JSON.stringify({t: event.t, e: event})));
  const payload = [JSON.stringify(meta)].concat(lines).join('\n');
  const url = URL.createObjectURL(new Blob([payload], {type: 'application/x-ndjson'}));
  const name = filename || `tweb-memory-${new Date().toISOString().replace(/[:.]/g, '-')}.ndjson`;
  createDownloadAnchor(url, name, () => setTimeout(() => URL.revokeObjectURL(url), 10000));
}

export function clearMemoryWatch() {
  try {
    localStorage.removeItem(LOG_KEY);
    localStorage.removeItem(EVENTS_KEY);
  } catch(e) {}
  console.log('[memoryWatch] samples dropped.');
}

export function getMemoryLogEntries(): LogEntry[] {
  const samples = readLog().map(({t, m}): LogEntry => ({t, src: 'memory', level: LogTypes.Log, prefix: '[memory]', args: [m]}));
  const records = readEvents().map((event): LogEntry => ({t: event.t, src: 'memory', level: LogTypes.Log, prefix: '[memory record]', args: [event]}));
  return samples.concat(records);
}

if(MOUNT_CLASS_TO) {
  MOUNT_CLASS_TO.memoryWatch = startMemoryWatch;
  MOUNT_CLASS_TO.memoryWatchStop = stopMemoryWatch;
  MOUNT_CLASS_TO.memoryWatchSummary = summary;
  MOUNT_CLASS_TO.memoryWatchLog = readLog;
  MOUNT_CLASS_TO.downloadMemoryWatch = download;
  MOUNT_CLASS_TO.clearMemoryWatch = clearMemoryWatch;

  const config = readStoredJSON<WatchConfig>(CONFIG_KEY);
  if(config?.intervalMinutes) {
    startMemoryWatch(config.intervalMinutes);
  } else if(Modes.memoryWatch) {
    startMemoryWatch(DEFAULT_INTERVAL_MINUTES, true);
  }
}
