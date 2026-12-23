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

/** All snapshots together. The browser allows about 5 MB per site, shared with HA itself. */
export const LAST_OPTION_TOTAL_CHARS = 1_500_000;
export const LAST_OPTION_MAX_ENTRIES = 60;
const INDEX_KEY = `${LAST_OPTION_KEY_PREFIX}index`;

/** Minimal Storage surface we need (lets tests pass a fake). */
export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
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

/** Snapshot keys with their last save time; ones from before the index count as oldest. */
function readIndex(storage: StorageLike): Map<string, number> {
  let saved: Record<string, unknown> = {};
  try {
    saved = (JSON.parse(storage.getItem(INDEX_KEY) ?? "{}") ?? {}) as Record<string, unknown>;
  } catch {
    // unreadable index: every snapshot counts as oldest
  }
  const out = new Map<string, number>();
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(LAST_OPTION_KEY_PREFIX) || key === INDEX_KEY) continue;
    out.set(key, Number(saved[key]) || 0);
  }
  return out;
}

/** Drop the oldest snapshots until `key` with `size` characters fits. */
function makeRoom(storage: StorageLike, key: string, size: number): Map<string, number> {
  const index = readIndex(storage);
  index.delete(key);
  const sizes = new Map([...index.keys()].map((k) => [k, storage.getItem(k)?.length ?? 0]));
  let total = size + [...sizes.values()].reduce((a, b) => a + b, 0);
  for (const [old] of [...index].sort((a, b) => a[1] - b[1])) {
    if (total <= LAST_OPTION_TOTAL_CHARS && index.size < LAST_OPTION_MAX_ENTRIES) break;
    storage.removeItem(old);
    index.delete(old);
    total -= sizes.get(old) ?? 0;
  }
  return index;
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
  nowMs = Date.now(),
): boolean {
  if (!storage || !key) return false;
  try {
    const text = JSON.stringify(option);
    if (typeof text !== "string" || text.length >= maxChars) return false;
    const index = makeRoom(storage, key, text.length);
    storage.setItem(key, text);
    index.set(key, nowMs);
    storage.setItem(INDEX_KEY, JSON.stringify(Object.fromEntries(index)));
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
