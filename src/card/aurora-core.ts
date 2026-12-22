import type { HassEntity, HomeAssistant } from "../ha-types";

/** Shared, DOM-free logic of the Aurora cards: colours, thresholds, stale data, number format. */

export type Tone = "ok" | "warn" | "alert" | "info" | "off";

/** One colour per meaning, on every tab and in every chart. */
export const ROLE_COLORS: Record<string, string> = {
  solar: "#f5b82e",
  battery: "#35c9b8",
  home: "#a77bff",
  import: "#7b86f5",
  export: "#4fb3ff",
  car: "#f48fb1",
  heat: "#ff8a5c",
  water: "#4dd0e1",
  light: "#ffc94d",
  neutral: "#aab4d6",
};

export const TONE_COLORS: Record<Tone, string> = {
  ok: "#5ad48a",
  warn: "#ff9f43",
  alert: "#ff6464",
  info: "#7cc4ff",
  off: "#8c96b8",
};

export interface Threshold {
  above?: number;
  below?: number;
  state?: string | string[];
  /** Matches every state except these (unavailable counts as a match). */
  state_not?: string | string[];
  tone: Tone;
  label?: string;
}

export type ValueFormat = "time" | "day" | "datetime" | "relative";

export interface ValueConfig {
  entity?: string;
  /** Jinja template instead of a state; rendered by HA. A plain number keeps `unit` and `precision`. */
  template?: string;
  format?: ValueFormat;
  attribute?: string;
  unit?: string;
  precision?: number;
  map?: Record<string, string>;
  thresholds?: Threshold[];
  /** Hours after which the reading is marked old. */
  stale_after?: number;
  /** Attribute with the capture time; default last_updated. */
  stale_attribute?: string;
}

export interface Reading {
  available: boolean;
  raw: string;
  num?: number;
  text: string;
  unit: string;
  tone?: Tone;
  toneLabel?: string;
  stale?: string;
}

export function toNumber(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v !== "string" || v.trim() === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export function matchThreshold(
  raw: string,
  num: number | undefined,
  list?: Threshold[],
): Threshold | undefined {
  return list?.find((t) => {
    if (t.state_not !== undefined) return ![t.state_not].flat().includes(raw);
    if (t.state !== undefined) {
      return Array.isArray(t.state) ? t.state.includes(raw) : t.state === raw;
    }
    if (num === undefined || (t.above === undefined && t.below === undefined)) return false;
    return (t.above === undefined || num > t.above) && (t.below === undefined || num < t.below);
  });
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Dates from HA states: ISO, "YYYY-MM-DD HH:MM:SS" (local) or "HH:MM:SS". */
export function formatDate(raw: string, format: ValueFormat, now = Date.now()): string | undefined {
  const clock = /^(\d{2}):(\d{2})(:\d{2})?$/.exec(raw);
  if (clock) return `${clock[1]}:${clock[2]}`;
  const d = new Date(raw.replace(/^(\d{4}-\d{2}-\d{2}) /, "$1T"));
  if (Number.isNaN(d.getTime())) return undefined;
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (format === "time") return time;
  if (format === "relative") {
    const ms = d.getTime() - now;
    const h = Math.abs(ms) / 3_600_000;
    const [n, unit] =
      h < 1
        ? [h * 60, "min"]
        : h < 48
          ? [h, "h"]
          : h < 24 * 60
            ? [h / 24, "days"]
            : [h / 730, "months"];
    return ms < 0 ? `${Math.round(n)} ${unit} ago` : `in ${Math.round(n)} ${unit}`;
  }
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const diff = Math.round((midnight(d.getTime()) - midnight(now)) / 86_400_000);
  const day =
    diff === 0
      ? "Today"
      : diff === 1
        ? "Tomorrow"
        : diff === -1
          ? "Yesterday"
          : d.toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short" });
  return format === "day" ? day : `${day}, ${time}`;
}

export function ageLabel(ms: number): string {
  const h = ms / 3_600_000;
  if (h < 1) return `${Math.max(1, Math.round(ms / 60_000))} min old`;
  if (h < 48) return `${Math.round(h)} h old`;
  return `${Math.round(h / 24)} days old`;
}

function defaultPrecision(n: number, unit: string): number {
  if (unit === "%" || unit === "W" || unit === "lx" || unit === "km") return 0;
  if (unit === "" && Number.isInteger(n)) return 0;
  if (unit === "kWh" && Math.abs(n) >= 100) return 0;
  return 1;
}

export function readValue(
  states: HomeAssistant["states"] | undefined,
  cfg: ValueConfig,
  now = Date.now(),
  rendered?: string,
): Reading {
  const st: HassEntity | undefined = cfg.entity ? states?.[cfg.entity] : undefined;
  const value = cfg.template ? rendered : cfg.attribute ? st?.attributes[cfg.attribute] : st?.state;
  const raw = value === undefined || value === null ? "" : String(value);
  if ((!st && !cfg.template) || raw === "" || raw === "unavailable" || raw === "unknown") {
    return { available: false, raw, text: "–", unit: "" };
  }
  let num = toNumber(raw);
  let unit =
    cfg.unit ??
    (cfg.attribute || cfg.template ? "" : String(st?.attributes.unit_of_measurement ?? ""));
  if (num !== undefined && unit === "MWh") {
    num *= 1000;
    unit = "kWh";
  }
  const hit = matchThreshold(raw, num, cfg.thresholds);
  let text = cfg.map?.[raw] ?? (cfg.format ? formatDate(raw, cfg.format, now) : undefined);
  if (text === undefined) {
    if (num !== undefined) {
      const p = cfg.precision ?? defaultPrecision(num, unit);
      text = num.toLocaleString("en-IE", { minimumFractionDigits: p, maximumFractionDigits: p });
      if (/^-0([.]0+)?$/.test(text)) text = text.slice(1);
    } else if (cfg.template) {
      text = raw;
    } else {
      text = raw.charAt(0).toUpperCase() + raw.slice(1).replace(/_/g, " ");
    }
  } else unit = "";
  if ((unit === "€" || unit === "EUR") && num !== undefined) {
    text = num < 0 ? `-€${text.slice(1)}` : `€${text}`;
    unit = "";
  }
  const out: Reading = { available: true, raw, num, text, unit };
  if (hit) {
    out.tone = hit.tone;
    out.toneLabel = hit.label;
  }
  if (cfg.stale_after !== undefined && st) {
    const captured = cfg.stale_attribute ? st.attributes[cfg.stale_attribute] : st.last_updated;
    const t = Date.parse(String(captured ?? ""));
    if (Number.isFinite(t) && now - t > cfg.stale_after * 3_600_000) out.stale = ageLabel(now - t);
  }
  return out;
}

export interface FlowItem {
  height: number;
  span: number;
}
export interface FlowBox {
  x: number;
  y: number;
  width: number;
}

export function flowColumns(width: number, minWidth: number, gap: number, max: number): number {
  return Math.min(Math.max(1, Math.floor((width + gap) / (minWidth + gap))), Math.max(1, max));
}

/** Shortest-column packing: no holes under short sections, source order kept on one column. */
export function flowLayout(
  items: FlowItem[],
  width: number,
  columns: number,
  gap: number,
): { boxes: FlowBox[]; height: number } {
  const colW = (width - gap * (columns - 1)) / columns;
  const tops: number[] = new Array<number>(columns).fill(0);
  const boxes = items.map((item) => {
    const span = Math.min(Math.max(1, item.span), columns);
    const w = colW * span + gap * (span - 1);
    if (item.height <= 0) return { x: 0, y: 0, width: w };
    let best = 0;
    let bestTop = Infinity;
    for (let c = 0; c + span <= columns; c++) {
      const top = Math.max(...tops.slice(c, c + span));
      if (top < bestTop - 1) {
        best = c;
        bestTop = top;
      }
    }
    for (let c = best; c < best + span; c++) tops[c] = bestTop + item.height + gap;
    return { x: best * (colW + gap), y: bestTop, width: w };
  });
  return { boxes, height: Math.max(0, Math.max(...tops) - gap) };
}

/** SVG path for a sparkline in a w x h box. */
export function sparkPath(values: number[], w: number, h: number): string {
  if (values.length < 2) return "";
  const lo = Math.min(...values);
  const range = Math.max(...values) - lo || 1;
  return values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - ((v - lo) / range) * (h - 3) - 1.5;
      return `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join("");
}
