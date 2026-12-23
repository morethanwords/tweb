import type {MessageMedia} from '@layer';
import clamp from '@helpers/number/clamp';
import mapDeleteWhere from '@helpers/mapDeleteWhere';
import mapSetNewest, {trimMapOldest} from '@helpers/mapSetNewest';

export const WIDGET_MIN_WIDTH = 200;
export const WIDGET_MIN_HEIGHT = 50;
export const WIDGET_MAX_HEIGHT = 600;

const heights = new Map<string, {height: number, layout?: string}>();
export const MAX_REMEMBERED_HEIGHTS = 1000;

export type StoredWidgetHeight = [fullMid: string, height: number, layout?: string];

const STORE_SEPARATOR = '@';

// Scheduled messages and admin-log entries have separate ID spaces. Keep their heights in memory only.
export function getWidgetKey(accountNumber: number, peerId: PeerId, mid: number, store?: string) {
  return `${accountNumber}_${peerId}_${mid}` + (store ? STORE_SEPARATOR + store : '');
}

export function getWidgetFixedHeight(height?: number) {
  return height ? clamp(height, WIDGET_MIN_HEIGHT, WIDGET_MAX_HEIGHT) : undefined;
}

const listeners = new Set<(key?: string) => void>();

export function onWidgetHeightRemembered(listener: (key?: string) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function rememberWidgetHeight(key: string, height: number, layout?: string) {
  mapSetNewest(heights, key, {height, layout}, MAX_REMEMBERED_HEIGHTS);
  listeners.forEach((listener) => listener(key));
}

const accountPrefix = (accountNumber: number) => accountNumber + '_';

export function restoreWidgetHeights(accountNumber: number, stored: StoredWidgetHeight[]) {
  const remembered = [...heights];
  heights.clear();
  for(const [fullMid, height, layout] of stored) heights.set(accountPrefix(accountNumber) + fullMid, {height, layout});
  for(const [key, entry] of remembered) mapSetNewest(heights, key, entry);
  trimMapOldest(heights, MAX_REMEMBERED_HEIGHTS);
  listeners.forEach((listener) => listener());
}

export function getStoredWidgetHeights(accountNumber: number): StoredWidgetHeight[] {
  const prefix = accountPrefix(accountNumber);
  const stored: StoredWidgetHeight[] = [];
  for(const [key, {height, layout}] of heights) {
    if(key.startsWith(prefix) && !key.includes(STORE_SEPARATOR)) stored.push([key.slice(prefix.length), height, layout]);
  }

  return stored;
}

export function forgetWidgetHeights(filter: (key: string) => boolean) {
  let forgotten: string;
  mapDeleteWhere(heights, (key) => filter(key) && !!(forgotten = key));
  if(forgotten) listeners.forEach((listener) => listener(forgotten));
}

export function getRememberedWidgetHeight(key: string, layout?: string) {
  const entry = heights.get(key);
  return entry && (layout === undefined || entry.layout === layout) ? entry.height : undefined;
}

export function getWidgetHeightAtLeast(media: MessageMedia.messageMediaWidget, key: string, layout: string) {
  return getWidgetFixedHeight(media.height) ?? getRememberedWidgetHeight(key, layout) ?? WIDGET_MIN_HEIGHT;
}
