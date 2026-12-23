import type { EChartsOption } from "echarts";
import type { LovelaceCardConfig } from "./ha-types";

export type EchartsRawCardConfig = LovelaceCardConfig & {
  option: EChartsOption;
  height?: string;
  renderer?: "canvas" | "svg";
  title?: string;

  /* echarts-live-card options ------------------------------------- */

  /** Show the "Loading…" overlay while history/statistics load. Default false. */
  show_loading?: boolean;
  /** Keep the chart instance when the card is detached (view switch). Default true. */
  keep_chart_on_detach?: boolean;
  /** Draw the last chart from localStorage instantly on load. Default true. */
  cache_last_chart?: boolean;
  /** Optional explicit localStorage key for cache_last_chart. */
  cache_key?: string;
  /** Size limit per cached chart in kB. Default 400. */
  cache_max_kb?: number;
  /** "local" (survives app restarts, default) or "session" (this tab only). */
  cache_storage?: "local" | "session";
  /** Re-open an open tooltip at the same spot after a data refresh. Default true. */
  keep_tooltip?: boolean;
  /** Touch highlight: "hold" = only while touching, "off" = never, "default" = ECharts. */
  touch_emphasis?: "default" | "hold" | "off";
  /** "merge": refreshes replace series only; "replace": full setOption. Default "merge". */
  update_mode?: "merge" | "replace";
  /** No card background, border, shadow or blur. Default false. */
  frameless?: boolean;
  /** CSS custom properties set on the card, e.g. { "--ha-card-border-radius": "18px" }. */
  variables?: Record<string, string | number>;

  debug?:
    | boolean
    | {
        show_resolved_option?: boolean;
        log_resolved_option?: boolean;
        max_chars?: number;
      };
};

/* ------------------------------------------------------------------
 * Token + transform types
 * ------------------------------------------------------------------ */

export type TokenMap =
  | "log"
  | "sqrt"
  | { type: "log"; base?: number; add?: number }
  | { type: "sqrt" }
  | { type: "pow"; pow: number };

export type TokenObject = {
  $entity: string;
  $attr?: string;
  $coerce?: "auto" | "number" | "string" | "bool";
  $default?: unknown;

  $map?: TokenMap;
  $abs?: boolean;
  $scale?: number;
  $offset?: number;
  $min?: number;
  $max?: number;
  $clamp?: [number, number];
  $round?: number;
};

/* ------------------------------------------------------------------
 * $data generator (Phase 2.2C)
 * ------------------------------------------------------------------ */

export type DataMode = "pairs" | "names" | "values";
export type EntitySpec = string | { id: string; name?: string };

export type DataGenerator = {
  $data: {
    entities: EntitySpec[];
    mode?: DataMode;
    name_from?: "friendly_name" | "entity_id";

    attr?: string;
    coerce?: TokenObject["$coerce"];
    default?: unknown;

    // legacy
    include_unavailable?: boolean;

    // 2.2C
    exclude_unavailable?: boolean; // default true
    exclude_zero?: boolean; // default false
    sort?: "asc" | "desc" | "none"; // default none
    limit?: number;

    transforms?: {
      map?: TokenObject["$map"];
      abs?: boolean;
      scale?: number;
      offset?: number;
      min?: number;
      max?: number;
      clamp?: [number, number];
      round?: number;
    };
  };
};

/* ------------------------------------------------------------------
 * $history generator (Phase 2.3)
 * ------------------------------------------------------------------ */

export type HistoryMode = "values" | "series";

export type HistoryGenerator = {
  $history: {
    entities: EntitySpec[];

    hours?: number;
    start?: string | number;
    end?: string | number;

    mode?: HistoryMode; // default "values" if one entity, otherwise "series"
    name_from?: "friendly_name" | "entity_id";

    attr?: string;
    coerce?: TokenObject["$coerce"];
    default?: unknown;

    transforms?: DataGenerator["$data"]["transforms"];

    series_type?: "line" | "bar" | "scatter"; // default "line"
    show_symbol?: boolean; // default false

    /** Downsampling. `round`: decimals applied after averaging (e.g. 1). */
    sample?: { max_points: number; method?: "mean" | "last"; round?: number };

    cache_seconds?: number;

    // optional per-series override by display name OR entity_id
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- ECharts series options are open-ended
    series_overrides?: Record<string, Record<string, any>>;

    // optional: you can re-enable minimal_response later if you want
    minimal_response?: boolean; // default false
  };
};

/* ------------------------------------------------------------------
 * $statistics generator
 * ------------------------------------------------------------------ */

export type StatisticType = "mean" | "min" | "max" | "sum" | "change" | "state";
export type StatisticPeriod = "5minute" | "hour" | "day" | "week" | "month";
export type StatisticsMode = "values" | "series" | "pairs";

export type StatisticsGenerator = {
  $statistics: {
    entities: EntitySpec[];

    /** Aggregation period — default "day" */
    period?: StatisticPeriod;

    /** Which statistic to use — default "change" */
    stat_type?: StatisticType;

    /** How many days of statistics to fetch — default 14 */
    days?: number;

    /** Explicit start/end overrides (ISO string or epoch ms) */
    start?: string | number;
    end?: string | number;

    /** Output mode — default "values" for 1 entity, "series" for multiple */
    mode?: StatisticsMode;

    name_from?: "friendly_name" | "entity_id";

    /** Series type for mode: "series" — default "bar" */
    series_type?: "line" | "bar" | "scatter";

    /** Cache TTL — default 300 (5 min, statistics don't change fast) */
    cache_seconds?: number;
    /** Decimals of the values, 0-10. Default 2. */
    round?: number;

    /**
     * Unit conversion done by Home Assistant, passed straight to
     * recorder/statistics_during_period, e.g. `{ energy: "kWh" }`.
     */
    units?: Record<string, string>;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- ECharts series options are open-ended
    series_overrides?: Record<string, Record<string, any>>;
  };
};
