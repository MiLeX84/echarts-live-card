import type { ForecastItem } from "./met-eireann";

/**
 * Open-Meteo hourly forecast (no key, CORS-enabled), used by met-eireann-live-card's
 * day pop-up for the hours the weather entity's own hourly forecast does not cover.
 */

const HOUR_MS = 3_600_000;

export interface OpenMeteoUnits {
  temperature?: unknown;
  wind?: unknown;
  rain?: unknown;
}

const WIND_UNIT: Record<string, string> = { "m/s": "ms", mph: "mph", kn: "kn", kt: "kn" };

/** Request URL. The location is rounded to 2 decimals (about 1 km) before it leaves the browser. */
export function openMeteoUrl(
  latitude: number,
  longitude: number,
  days: number,
  units: OpenMeteoUnits = {},
): string {
  const params = new URLSearchParams({
    latitude: latitude.toFixed(2),
    longitude: longitude.toFixed(2),
    hourly:
      "temperature_2m,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day",
    timeformat: "unixtime",
    forecast_days: String(Math.min(16, Math.max(1, Math.ceil(days)))),
  });
  if (String(units.temperature ?? "").includes("F")) params.set("temperature_unit", "fahrenheit");
  const wind = WIND_UNIT[String(units.wind ?? "").toLowerCase()];
  if (wind) params.set("wind_speed_unit", wind);
  if (units.rain === "in") params.set("precipitation_unit", "inch");
  return `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
}

/** WMO weather code → Home Assistant condition. */
export function wmoCondition(code: number | undefined): string | undefined {
  if (code === undefined) return undefined;
  if (code <= 1) return "sunny";
  if (code === 2) return "partlycloudy";
  if (code === 3) return "cloudy";
  if (code === 45 || code === 48) return "fog";
  if ([56, 57, 66, 67].includes(code)) return "snowy-rainy";
  if (code === 65 || code === 82) return "pouring";
  if ((code >= 51 && code <= 63) || code === 80 || code === 81) return "rainy";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snowy";
  if (code >= 95) return "lightning-rainy";
  return undefined;
}

/**
 * Response → forecast items. Precipitation and gusts are values for the preceding hour,
 * so the slot starting at t takes them from t+1h.
 */
export function parseOpenMeteo(raw: unknown): ForecastItem[] {
  const hourly = (raw as { hourly?: Record<string, unknown> } | null)?.hourly;
  const times = hourly?.time;
  if (!hourly || !Array.isArray(times)) throw new Error("unexpected response");
  const at = (key: string, i: number): number | undefined => {
    const list = hourly[key];
    const v: unknown = Array.isArray(list) ? list[i] : undefined;
    return typeof v === "number" && Number.isFinite(v) ? v : undefined;
  };
  const out: ForecastItem[] = [];
  times.forEach((sec: unknown, i) => {
    const temperature = at("temperature_2m", i);
    if (typeof sec !== "number" || temperature === undefined) return;
    const isDay = at("is_day", i);
    out.push({
      datetime: new Date(sec * 1000).toISOString(),
      condition: wmoCondition(at("weather_code", i)),
      temperature,
      precipitation: at("precipitation", i + 1),
      wind_speed: at("wind_speed_10m", i),
      wind_bearing: at("wind_direction_10m", i),
      wind_gust_speed: at("wind_gusts_10m", i + 1),
      ...(isDay === undefined ? {} : { is_daytime: isDay === 1 }),
    });
  });
  return out;
}

export interface DayHours {
  items: ForecastItem[];
  /** How many of `items` come from the extra source. */
  extraCount: number;
  /** Hours in the range that neither source covers. */
  missing: number;
}

/** Hours of [startMs, endMs) not yet over, from `primary` first and `extra` where it has none. */
export function mergeDayHours(
  primary: ForecastItem[],
  extra: ForecastItem[],
  startMs: number,
  endMs: number,
  nowMs: number,
): DayHours {
  const index = (list: ForecastItem[]) => new Map(list.map((h) => [Date.parse(h.datetime), h]));
  const first = index(primary);
  const second = index(extra);
  const result: DayHours = { items: [], extraCount: 0, missing: 0 };
  // Hourly forecasts often start at the next full hour; the running hour is then not a gap.
  const next = Math.min(...[...first.keys()].filter((t) => t + HOUR_MS > nowMs));
  const from = next <= nowMs + HOUR_MS ? next : nowMs - HOUR_MS + 1;
  for (let t = startMs; t < endMs; t += HOUR_MS) {
    if (t < from) continue;
    const own = first.get(t);
    const item = own ?? second.get(t);
    if (!item) result.missing++;
    else {
      result.items.push(item);
      if (!own) result.extraCount++;
    }
  }
  return result;
}
