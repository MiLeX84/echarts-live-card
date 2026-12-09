/**
 * Last-option cache (echarts-live-card).
 *
 * Keeps the last fully resolved ECharts option per card in localStorage so a
 * card can draw its previous chart instantly on page load / view switch,
 * before fresh history or statistics data arrives.
 */

export const LAST_OPTION_KEY_PREFIX = "echarts-live-card:";

/** Upper bound for one cached option (characters of JSON). */
export const LAST_OPTION_MAX_CHARS = 400_000;

/** Minimal Storage surface we need (lets tests pass a fake). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Stable 32-bit string hash (Java-style). Not cryptographic; only used to
 * derive a storage key from the card's configured option.
 */
export function hashString(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) | 0;
  }
  return hash;
}

/**
 * Storage key for a card. An explicit `cacheKey` wins; otherwise the key is
 * derived from the configured (unresolved) option, so two cards with the same
 * config share a snapshot and any config edit starts a fresh one.
 */
export function lastOptionStorageKey(configOption: unknown, cacheKey?: string): string | undefined {
  if (typeof cacheKey === "string" && cacheKey.trim() !== "") {
    return `${LAST_OPTION_KEY_PREFIX}k:${cacheKey.trim()}`;
  }
  try {
    const text = JSON.stringify(configOption ?? null);
    return `${LAST_OPTION_KEY_PREFIX}${text.length}:${hashString(text)}`;
  } catch {
    return undefined;
  }
}

/** Read a cached option. Returns undefined for missing, unreadable or non-object data. */
export function loadLastOption(
  storage: StorageLike | undefined,
  key: string | undefined,
): Record<string, unknown> | undefined {
  if (!storage || !key) return undefined;
  try {
    const text = storage.getItem(key);
    if (!text) return undefined;
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/**
 * Store a resolved option. Skips silently when storage is unavailable, the
 * option cannot be serialised, it exceeds `maxChars`, or the quota is full.
 * Returns true when the option was written.
 */
export function saveLastOption(
  storage: StorageLike | undefined,
  key: string | undefined,
  option: unknown,
  maxChars = LAST_OPTION_MAX_CHARS,
): boolean {
  if (!storage || !key) return false;
  try {
    const text = JSON.stringify(option);
    if (typeof text !== "string" || text.length >= maxChars) return false;
    storage.setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

/**
 * window.localStorage (default) or window.sessionStorage, or undefined where
 * storage is blocked (private mode, sandbox).
 */
export function browserStorage(kind: "local" | "session" = "local"): StorageLike | undefined {
  try {
    if (typeof window === "undefined") return undefined;
    return kind === "session" ? window.sessionStorage : window.localStorage;
  } catch {
    return undefined;
  }
}
