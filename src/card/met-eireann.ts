import type { HomeAssistant } from "../ha-types";

/**
 * Helpers for met-eireann-live-card: config, the Met Éireann warnings feed,
 * and the mapping of warnings onto hours and days. No DOM here, so it is unit-tested.
 */

export interface MetEireannCardConfig {
  type: string;
  /** Weather entity with hourly (and optionally daily) forecasts, e.g. the Met Éireann integration. */
  entity: string;
  title?: string;
  /** Met Éireann warning region code, e.g. EI07. Fetched from met.ie in the browser. */
  region?: string;
  /** Full warnings feed URL; overrides `region`. */
  warnings_url?: string;
  /** Sensor whose `warnings` attribute holds the feed (list). Used instead of fetching. */
  warnings_entity?: string;
  /** Minutes between warnings fetches. Default 10. */
  refresh_minutes?: number;
  /** Hours in the strip. Default: all the forecast gives. */
  hours?: number;
  /** Days in the day row. 0 hides it. Default 7. */
  days?: number;
  show_warnings?: boolean;
  /** Warning descriptions open by default. Default false. */
  expand_warnings?: boolean;
  /** Include warnings that have not started yet (multi-day). Default true. */
  show_upcoming?: boolean;
  /** Colour gust values by strength. Default true. */
  gust_colors?: boolean;
  /** Tap a day or an hour for that day's hourly forecast. Default true. */
  day_popup?: boolean;
  /** Source for pop-up hours the entity does not cover. Default "open-meteo". */
  extra_hours?: "open-meteo" | "none";
  [key: string]: unknown;
}

export type WarningLevel = "yellow" | "orange" | "red" | "unknown";

export interface MetWarning {
  id: string;
  level: WarningLevel;
  type: string;
  headline: string;
  description: string;
  onset: number;
  expiry: number;
  regions: string[];
}

export interface ForecastItem {
  datetime: string;
  condition?: string;
  temperature?: number;
  templow?: number;
  precipitation?: number;
  precipitation_probability?: number;
  wind_speed?: number;
  wind_gust_speed?: number;
  wind_bearing?: number;
  is_daytime?: boolean;
}

export const MET_DEFAULTS = {
  refresh_minutes: 10,
  days: 7,
  show_warnings: true,
  expand_warnings: false,
  show_upcoming: true,
} as const;

export const LEVEL_RANK: Record<WarningLevel, number> = {
  unknown: 0,
  yellow: 1,
  orange: 2,
  red: 3,
};

export const LEVEL_COLOR: Record<WarningLevel, string> = {
  yellow: "#f5d200",
  orange: "#ff8c00",
  red: "#e0001b",
  unknown: "#9e9e9e",
};

function num(value: unknown): number | undefined {
  const n = typeof value === "string" ? Number.parseFloat(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

export function validateMetConfig(config: unknown): MetEireannCardConfig {
  if (!config || typeof config !== "object") {
    throw new Error("[met-eireann-live-card] Invalid configuration");
  }
  const cfg = config as MetEireannCardConfig;
  if (typeof cfg.entity !== "string" || !cfg.entity.startsWith("weather.")) {
    throw new Error("[met-eireann-live-card] 'entity' must be a weather entity");
  }
  if (cfg.region !== undefined && !/^[A-Za-z0-9_-]+$/.test(String(cfg.region))) {
    throw new Error("[met-eireann-live-card] 'region' must be a code like EI07");
  }
  if (cfg.warnings_url !== undefined && !/^https:\/\//.test(String(cfg.warnings_url))) {
    throw new Error("[met-eireann-live-card] 'warnings_url' must be an https URL");
  }
  for (const key of ["hours", "days", "refresh_minutes"] as const) {
    if (cfg[key] !== undefined) {
      const n = num(cfg[key]);
      if (n === undefined || n < 0) {
        throw new Error(`[met-eireann-live-card] '${key}' must be a number of 0 or more`);
      }
    }
  }
  if (cfg.extra_hours !== undefined && !["open-meteo", "none"].includes(String(cfg.extra_hours))) {
    throw new Error("[met-eireann-live-card] 'extra_hours' must be open-meteo or none");
  }
  return cfg;
}

export function warningsUrl(cfg: MetEireannCardConfig): string | undefined {
  if (cfg.warnings_entity) return undefined;
  if (cfg.warnings_url) return cfg.warnings_url;
  if (cfg.region) {
    return `https://www.met.ie/Open_Data/json/warning_${String(cfg.region).toUpperCase()}.json`;
  }
  return undefined;
}

export function normalizeLevel(level: unknown, severity?: unknown): WarningLevel {
  const l = String(level ?? "").toLowerCase();
  if (l.includes("red")) return "red";
  if (l.includes("orange")) return "orange";
  if (l.includes("yellow")) return "yellow";
  const s = String(severity ?? "").toLowerCase();
  if (s === "extreme") return "red";
  if (s === "severe") return "orange";
  if (s === "moderate" || s === "minor") return "yellow";
  return "unknown";
}

function pick(obj: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) return obj[key];
  }
  return undefined;
}

function toMs(value: unknown): number | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const ms = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

/**
 * Parse the feed (a list, a JSON string of one, or `{warnings: [...]}`) into warnings.
 * Items without a valid onset/expiry are dropped. Field names are matched loosely.
 */
export function parseWarnings(raw: unknown): MetWarning[] {
  let data = raw;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      return [];
    }
  }
  if (data && !Array.isArray(data) && typeof data === "object") {
    data = (data as Record<string, unknown>).warnings ?? (data as Record<string, unknown>).items;
  }
  if (!Array.isArray(data)) return [];

  const out: MetWarning[] = [];
  data.forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const obj = item as Record<string, unknown>;
    const onset = toMs(pick(obj, "onset", "start", "issued"));
    const expiry = toMs(pick(obj, "expiry", "expires", "end"));
    if (onset === undefined || expiry === undefined) return;
    const regions = pick(obj, "regions", "region");
    out.push({
      id: String(pick(obj, "id", "capId") ?? `w${idx}`),
      level: normalizeLevel(pick(obj, "level", "colour", "color"), obj.severity),
      type: String(pick(obj, "type", "event") ?? ""),
      headline: String(pick(obj, "headline", "title") ?? ""),
      description: String(pick(obj, "description", "text") ?? ""),
      onset,
      expiry,
      regions: Array.isArray(regions) ? regions.map(String) : regions ? [String(regions)] : [],
    });
  });
  return out;
}

/**
 * Turn a feed response into warnings. Met Éireann drops a county's file while it has
 * no warnings, so 404 (and an empty body) means "none", not an error. Other non-2xx
 * statuses and unreadable bodies throw.
 */
export function warningsFromFeed(status: number, body: string): MetWarning[] {
  if (status === 404) return [];
  if (status < 200 || status >= 300) throw new Error(`HTTP ${status}`);
  if (body.trim() === "") return [];
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    throw new Error("unreadable feed");
  }
  return parseWarnings(data);
}

/** Warnings not yet expired, sorted by onset; upcoming ones only when asked. */
export function activeWarnings(
  warnings: MetWarning[],
  nowMs: number,
  includeUpcoming = true,
): MetWarning[] {
  return warnings
    .filter((w) => w.expiry > nowMs && (includeUpcoming || w.onset <= nowMs))
    .sort((a, b) => a.onset - b.onset || LEVEL_RANK[b.level] - LEVEL_RANK[a.level]);
}

/** Warnings overlapping [startMs, endMs), highest level first. */
export function warningsInRange(
  warnings: MetWarning[],
  startMs: number,
  endMs: number,
): MetWarning[] {
  return warnings
    .filter((w) => w.onset < endMs && w.expiry > startMs)
    .sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || a.onset - b.onset);
}

/** Highest warning level overlapping [startMs, endMs), or undefined. */
export function levelInRange(
  warnings: MetWarning[],
  startMs: number,
  endMs: number,
): WarningLevel | undefined {
  let best: WarningLevel | undefined;
  for (const w of warnings) {
    if (w.onset < endMs && w.expiry > startMs) {
      if (!best || LEVEL_RANK[w.level] > LEVEL_RANK[best]) best = w.level;
    }
  }
  return best;
}

/** Minutes after local midnight. */
function minuteOfDay(ms: number): number {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes();
}

/**
 * Night for an hourly slot. Uses the forecast's is_daytime when given, else
 * sun.sun's next rising/setting clock times (good for a day or two ahead).
 */
export function isNight(item: ForecastItem, hass: HomeAssistant | undefined): boolean {
  if (typeof item.is_daytime === "boolean") return !item.is_daytime;
  const sun = hass?.states?.["sun.sun"]?.attributes;
  const rise = toMs(sun?.next_rising);
  const set = toMs(sun?.next_setting);
  const t = toMs(item.datetime);
  if (rise === undefined || set === undefined || t === undefined) return false;
  const m = minuteOfDay(t);
  return m < minuteOfDay(rise) || m >= minuteOfDay(set);
}

const TEMP_STOPS: Array<[number, [number, number, number]]> = [
  [-5, [74, 84, 214]],
  [0, [33, 132, 235]],
  [5, [0, 165, 178]],
  [10, [56, 168, 84]],
  [15, [178, 176, 34]],
  [19, [245, 158, 11]],
  [23, [240, 104, 32]],
  [28, [220, 42, 42]],
];

/** Temperature colour (°C): blue → teal → green → amber → red. */
export function tempColor(t: number | undefined, alpha = 1): string {
  if (t === undefined || !Number.isFinite(t)) return "transparent";
  const css = (c: number[]) =>
    alpha < 1 ? `rgba(${c.join(",")},${alpha})` : `rgb(${c.join(",")})`;
  if (t <= TEMP_STOPS[0][0]) return css(TEMP_STOPS[0][1]);
  for (let i = 1; i < TEMP_STOPS.length; i++) {
    const [t1, c1] = TEMP_STOPS[i];
    if (t <= t1) {
      const [t0, c0] = TEMP_STOPS[i - 1];
      const f = (t - t0) / (t1 - t0);
      return css(c0.map((v, k) => Math.round(v + (c1[k] - v) * f)));
    }
  }
  return css(TEMP_STOPS[TEMP_STOPS.length - 1][1]);
}

/** Temperature in °C from the entity's unit. */
export function toCelsius(t: number | undefined, unit: string | undefined): number | undefined {
  return t !== undefined && String(unit ?? "").includes("F") ? ((t - 32) * 5) / 9 : t;
}

/** Opacity of the blue rain fill, 0 (dry) to 0.9 (4 mm/h or more). */
export function rainAlpha(mm: number | undefined): number {
  if (mm === undefined || !(mm > 0)) return 0;
  return Math.round(Math.min(0.9, 0.22 + 0.68 * Math.sqrt(Math.min(mm, 4) / 4)) * 100) / 100;
}

/** Mean wind colour (km/h), about Beaufort 0-2, 3, 4, 5, 6, 7+. */
export function windColor(kmh: number | undefined): string | undefined {
  if (kmh === undefined || !Number.isFinite(kmh)) return undefined;
  if (kmh >= 50) return "#ff4d4d";
  if (kmh >= 39) return "#ff8a3d";
  if (kmh >= 29) return "#f5c53b";
  if (kmh >= 20) return "#a4d44a";
  if (kmh >= 12) return "#4fcf8a";
  return "#3fc6d0";
}

/** Local midnight of the day containing ms. */
export function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Next local midnight (days are 23 or 25 hours long at a clock change). */
export function endOfDay(ms: number): number {
  const d = new Date(startOfDay(ms));
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  bull: "•",
  ndash: "–",
  mdash: "—",
  deg: "°",
};

/** A number outside Unicode in the feed must not stop the card from drawing. */
function codePoint(n: number): string {
  return n <= 0x10ffff ? String.fromCodePoint(n) : "";
}

/** Feed descriptions are HTML; turn them into plain lines (rendered as text, never as HTML). */
export function htmlToText(html: string): string {
  return html
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|ul|ol|li|h\d)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&#(\d+);/g, (_m, d: string) => codePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => codePoint(Number.parseInt(h, 16)))
    .replace(/&([a-z]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line !== "")
    .join("\n");
}

/** Wind speed in km/h from the entity's unit (km/h, m/s, mph, kn, ft/s). */
export function toKmh(value: number, unit: string | undefined): number {
  switch ((unit ?? "km/h").toLowerCase()) {
    case "m/s":
      return value * 3.6;
    case "mph":
      return value * 1.609344;
    case "kn":
    case "kt":
    case "knots":
      return value * 1.852;
    case "ft/s":
      return value * 1.09728;
    default:
      return value;
  }
}

/**
 * Gust colour bands (km/h). The top three follow Met Éireann's gust criteria for
 * yellow (90), orange (110) and red (130) wind warnings; below that, a calm-to-fresh scale.
 */
export const GUST_BANDS: Array<[number, string]> = [
  [130, "#e0001b"],
  [110, "#ff6d00"],
  [90, "#ffb300"],
  [70, "#ffd54f"],
  [50, "#c3dc4b"],
  [35, "#7ccb74"],
  [20, "#4dbfb2"],
];

export function gustColor(kmh: number | undefined): string | undefined {
  if (kmh === undefined || !Number.isFinite(kmh)) return undefined;
  for (const [min, color] of GUST_BANDS) if (kmh >= min) return color;
  return undefined;
}

/** Most common value, ties broken by first seen. */
function mode<T>(values: T[]): T | undefined {
  const counts = new Map<T, number>();
  let best: T | undefined;
  let bestCount = 0;
  for (const v of values) {
    const c = (counts.get(v) ?? 0) + 1;
    counts.set(v, c);
    if (c > bestCount) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

/**
 * Daily entry for the rest of today from the hourly forecast, when the daily
 * forecast starts tomorrow (the Met Éireann integration does). Undefined when
 * the daily list already has today or no hours of today are left.
 */
export function todayFromHourly(
  hourly: ForecastItem[],
  daily: ForecastItem[],
  nowMs: number,
): ForecastItem | undefined {
  const today = startOfDay(nowMs);
  if (daily.some((d) => startOfDay(Date.parse(d.datetime)) === today)) return undefined;
  const hours = hourly.filter((h) => {
    const t = Date.parse(h.datetime);
    return startOfDay(t) === today && t + 3_600_000 > nowMs;
  });
  if (!hours.length) return undefined;
  const temps = hours.map((h) => h.temperature).filter((t): t is number => typeof t === "number");
  const rain = hours.map((h) => h.precipitation).filter((r): r is number => typeof r === "number");
  return {
    datetime: new Date(today + 12 * 3_600_000).toISOString(),
    condition: mode(hours.map((h) => h.condition).filter((c): c is string => !!c)),
    temperature: temps.length ? Math.max(...temps) : undefined,
    templow: temps.length ? Math.min(...temps) : undefined,
    precipitation: rain.length ? Math.round(rain.reduce((a, b) => a + b, 0) * 10) / 10 : undefined,
  };
}
