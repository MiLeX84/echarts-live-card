import { isHistoryGenerator, isStatisticsGenerator } from "../tokens/guards";

/** Cache times used by the fetchers when a token has no `cache_seconds`. */
export const HISTORY_CACHE_SECONDS = 30;
export const STATISTICS_CACHE_SECONDS = 300;

/** Shortest cache time of all $history/$statistics tokens, counting each token's default. */
export function minHistoryCacheSecondsInOptionTree(
  option: unknown,
  fallback = HISTORY_CACHE_SECONDS,
): number {
  let min = Infinity;
  const add = (seconds: unknown, def: number) => {
    min = Math.min(min, typeof seconds === "number" && seconds > 0 ? seconds : def);
  };

  const walk = (v: unknown): void => {
    if (!v || typeof v !== "object") return;
    if (isHistoryGenerator(v)) add(v.$history.cache_seconds, HISTORY_CACHE_SECONDS);
    else if (isStatisticsGenerator(v)) {
      add(v.$statistics.cache_seconds, STATISTICS_CACHE_SECONDS);
    } else Object.values(v).forEach(walk);
  };

  walk(option);
  return Number.isFinite(min) ? min : fallback;
}
