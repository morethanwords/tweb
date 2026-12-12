/*
 * A choice kept in localStorage across reloads: a debug switch, a sandbox's view or filter. Storage may be out of reach
 * (a private window, blocked site data, a full quota): a read gives the fallback then, and a write is skipped.
 */

export function readStoredChoice<T extends string>(key: string, values: readonly T[], fallback?: T): T {
  try {
    const value = localStorage.getItem(key) as T;
    return values.includes(value) ? value : fallback;
  } catch{
    return fallback;
  }
}

export function readStoredText(key: string, fallback = '') {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch{
    return fallback;
  }
}

export function storeChoice(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch{
    return false;
  }
}

export function removeStored(key: string) {
  try {
    localStorage.removeItem(key);
  } catch{}
}

export function parseStoredJSON<T = any>(value: string): T {
  try {
    return JSON.parse(value);
  } catch{}
}

export function readStoredJSON<T = any>(key: string): T {
  return parseStoredJSON(readStoredText(key, null));
}
