/**
 * Touch / tooltip helpers (touch_emphasis, cache options).
 */

export type TouchEmphasis = "default" | "hold" | "off";

/** Normalise the `touch_emphasis` option; anything unknown means "default". */
export function normalizeTouchEmphasis(value: unknown): TouchEmphasis {
  return value === "hold" || value === "off" ? value : "default";
}

/** How long a touch highlight may stay at most in "hold" mode. */
export const HOLD_EMPHASIS_MAX_MS = 3000;

/**
 * Return a copy of `option` where every series has `emphasis.disabled: true`
 * (tapping or hovering never highlights). Other keys are kept as they are.
 */
export function withEmphasisDisabled<T>(option: T): T {
  if (!option || typeof option !== "object" || Array.isArray(option)) return option;
  const opt = option as Record<string, unknown>;
  const series = opt.series;
  const patch = (s: unknown): unknown => {
    if (!s || typeof s !== "object" || Array.isArray(s)) return s;
    const so = s as Record<string, unknown>;
    const emphasis =
      so.emphasis && typeof so.emphasis === "object" && !Array.isArray(so.emphasis)
        ? (so.emphasis as Record<string, unknown>)
        : {};
    return { ...so, emphasis: { ...emphasis, disabled: true } };
  };
  if (Array.isArray(series)) return { ...opt, series: series.map(patch) } as T;
  if (series && typeof series === "object") return { ...opt, series: patch(series) } as T;
  return option;
}

/** cache_max_kb → character limit (1 kB = 1024 chars); invalid values fall back to 400 kB. */
export function cacheLimitChars(kb: unknown): number {
  const n = typeof kb === "number" && Number.isFinite(kb) && kb > 0 ? kb : 400;
  return Math.round(Math.min(n, 4096) * 1024);
}
