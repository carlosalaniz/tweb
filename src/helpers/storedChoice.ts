/*
 * A choice kept in localStorage across reloads: a debug switch, a sandbox's view or filter. Storage may be out of reach
 * (a private window, blocked site data, a full quota): a read gives the fallback then, and a write is skipped.
 */

export function readStoredChoice<T extends string>(key: string, values: readonly T[], fallback: T): T;
export function readStoredChoice<T extends string>(key: string, values: readonly T[], fallback?: T): T | undefined;
export function readStoredChoice<T extends string>(key: string, values: readonly T[], fallback?: T): T | undefined {
  try {
    const value = localStorage.getItem(key) as T;
    return values.includes(value) ? value : fallback;
  } catch{
    return fallback;
  }
}

export function readStoredText(key: string, fallback?: string): string;
export function readStoredText<F extends string | null>(key: string, fallback: F): string | F;
export function readStoredText(key: string, fallback: string | null = ''): string | null {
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

export function parseStoredJSON<T = any>(value: string | null | undefined): T | undefined {
  if(!value) return undefined;
  try {
    return JSON.parse(value);
  } catch{
    return undefined;
  }
}

export function readStoredJSON<T = any>(key: string): T | undefined {
  return parseStoredJSON<T>(readStoredText(key, null));
}
