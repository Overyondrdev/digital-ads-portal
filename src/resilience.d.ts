// Types for ./resilience.js.
export function sleep(ms: number): Promise<void>;
export function retry<T>(fn: () => Promise<T>, opts?: { tries?: number; base?: number; wait?: (ms: number) => Promise<unknown>; label?: string }): Promise<T>;
export function quietly<T>(label: string, fn: () => Promise<T>): Promise<T | undefined>;
export function quietly<T, F>(label: string, fn: () => Promise<T>, fallback: F): Promise<T | F>;
