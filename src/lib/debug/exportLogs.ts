import DEBUG from '@config/debug';
import Modes, {setKeptFlag} from '@config/modes';
import createDownloadAnchor from '@helpers/dom/createDownloadAnchor';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import apiManagerProxy from '@lib/apiManagerProxy';
import {clearLogBuffer, getLogEntries, LogEntry, setLogBufferEnabled} from './logsBuffer';
import {clearMemoryWatch, getMemoryLogEntries} from './memoryWatch';

const WORKER_TIMEOUT = 5000;

export type LogsMeta = {
  __meta: true;
  version: string;
  versionFull: string;
  mode: string;
  ua: string;
  href: string;
  exportedAt: string;
  count: number;
};

export async function collectLogs(): Promise<LogEntry[]> {
  const all = getLogEntries();

  // noWorker: the worker shares this realm and buffer; pulling it back would duplicate entries
  if(!Modes.noWorker) {
    try {
      const master = MTProtoMessagePort.getMasterInstance();
      const workerLogs = await master?.invoke('getLogs', undefined, undefined, undefined, undefined, WORKER_TIMEOUT);
      if(workerLogs?.length) {
        all.push(...workerLogs);
      }
    } catch(err) {
      console.error('[logs] failed to collect worker logs:', err);
    }
  }

  if(!Modes.noServiceWorker) {
    try {
      const swLogs = await apiManagerProxy.serviceMessagePort?.invoke('getLogs', undefined, undefined, undefined, undefined, WORKER_TIMEOUT);
      if(swLogs?.length) {
        all.push(...swLogs);
      }
    } catch(err) {
      console.error('[logs] failed to collect service worker logs:', err);
    }
  }

  all.push(...getMemoryLogEntries());

  all.sort((a, b) => a.t - b.t);
  return all;
}

export function buildExportMeta(count: number, extra?: Record<string, any>): LogsMeta {
  return {
    __meta: true,
    version: import.meta.env.VITE_VERSION,
    versionFull: import.meta.env.VITE_VERSION_FULL,
    mode: import.meta.env.MODE,
    ua: navigator.userAgent,
    href: location.href,
    exportedAt: new Date().toISOString(),
    count,
    ...extra
  };
}

export async function createLogsFile(filename?: string): Promise<{file: File, count: number}> {
  const entries = await collectLogs();
  const lines = [JSON.stringify(buildExportMeta(entries.length))];
  for(const e of entries) {
    lines.push(JSON.stringify(e));
  }

  const file = new File(
    [lines.join('\n')],
    filename || `tweb-logs-${new Date().toISOString().replace(/[:.]/g, '-')}.ndjson`,
    {type: 'application/x-ndjson'}
  );
  return {file, count: entries.length};
}

export function downloadLogsFile(file: File) {
  const url = URL.createObjectURL(file);
  createDownloadAnchor(url, file.name, () => setTimeout(() => URL.revokeObjectURL(url), 10000));
}

export async function downloadLogs(filename?: string): Promise<void> {
  const {file} = await createLogsFile(filename);
  downloadLogsFile(file);
}

export function setLogsCollected(collected: boolean) {
  setKeptFlag('logs', collected);

  const enabled = DEBUG || collected;
  setLogBufferEnabled(enabled);
  if(!Modes.noWorker) {
    MTProtoMessagePort.getMasterInstance()?.invokeVoid('setLogBufferEnabled', enabled);
  }

  apiManagerProxy.serviceMessagePort?.invokeVoid('setLogBufferEnabled', enabled);
}

export function clearLogs() {
  clearLogBuffer();
  if(!Modes.noWorker) {
    MTProtoMessagePort.getMasterInstance()?.invokeVoid('clearLogs', undefined);
  }

  apiManagerProxy.serviceMessagePort?.invokeVoid('clearLogs', undefined);
  clearMemoryWatch();
}
