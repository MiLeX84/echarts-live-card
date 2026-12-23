import type { HomeAssistant } from "../ha-types";

export interface WindyCardConfig {
  type: string;
  /** Zone or device_tracker/person entity whose latitude/longitude centre the map. Default zone.home. */
  location?: string;
  latitude?: number;
  longitude?: number;
  zoom?: number;
  overlay?: string;
  product?: string;
  level?: string;
  metric_wind?: string;
  metric_temp?: string;
  metric_rain?: string;
  marker?: boolean;
  /** Decimals of the coordinates sent to windy.com, 0-4. Default 2 (about 1 km). */
  location_precision?: number;
  /** Card height in px (masonry) and the basis for the default sections rows. Default 450. */
  height?: number | string;
  /** Start locked (page scrolls past the map). Default true. */
  locked?: boolean;
  /** Reset and re-lock this many minutes after unlocking. 0 = never. Default 0. */
  auto_reset_minutes?: number;
  /** Show a button that opens the same view on windy.com. Default false. */
  show_open_link?: boolean;
  [key: string]: unknown;
}

export interface LatLon {
  lat: number;
  lon: number;
}

export const WINDY_DEFAULTS = {
  zoom: 7,
  overlay: "wind",
  product: "ecmwf",
  level: "surface",
  metric_wind: "default",
  metric_temp: "default",
  metric_rain: "default",
  marker: true,
  height: 450,
  location_precision: 2,
} as const;

function num(value: unknown): number | undefined {
  const n = typeof value === "string" ? Number.parseFloat(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
}

export function validateWindyConfig(config: unknown): WindyCardConfig {
  if (!config || typeof config !== "object") {
    throw new Error("[windy-live-card] Invalid configuration");
  }
  const cfg = config as WindyCardConfig;
  const hasLat = cfg.latitude !== undefined;
  const hasLon = cfg.longitude !== undefined;
  if (hasLat !== hasLon) {
    throw new Error("[windy-live-card] Set both 'latitude' and 'longitude', or neither");
  }
  if (hasLat && (num(cfg.latitude) === undefined || num(cfg.longitude) === undefined)) {
    throw new Error("[windy-live-card] 'latitude' and 'longitude' must be numbers");
  }
  if (cfg.zoom !== undefined) {
    const z = num(cfg.zoom);
    if (z === undefined || z < 3 || z > 17) {
      throw new Error("[windy-live-card] 'zoom' must be a number from 3 to 17");
    }
  }
  if (cfg.location !== undefined && typeof cfg.location !== "string") {
    throw new Error("[windy-live-card] 'location' must be an entity id");
  }
  return cfg;
}

/** Explicit coordinates win; otherwise the location entity (default zone.home). */
export function resolveLocation(
  config: WindyCardConfig,
  hass: HomeAssistant | undefined,
): LatLon | undefined {
  const lat = num(config.latitude);
  const lon = num(config.longitude);
  if (lat !== undefined && lon !== undefined) return { lat, lon };

  const entity = hass?.states?.[config.location ?? "zone.home"];
  const eLat = num(entity?.attributes?.latitude);
  const eLon = num(entity?.attributes?.longitude);
  if (eLat !== undefined && eLon !== undefined) return { lat: eLat, lon: eLon };
  return undefined;
}

/** Coordinates go to windy.com: 2 decimals is about 1 km, enough for a weather map. */
function rounder(config: WindyCardConfig): (n: number) => string {
  const p = num(config.location_precision) ?? WINDY_DEFAULTS.location_precision;
  const factor = 10 ** Math.min(4, Math.max(0, Math.round(p)));
  return (n) => String(Math.round(n * factor) / factor);
}

export function buildWindyEmbedUrl(config: WindyCardConfig, loc: LatLon): string {
  const d = WINDY_DEFAULTS;
  const round = rounder(config);
  const params = new URLSearchParams({
    type: "map",
    location: "coordinates",
    lat: round(loc.lat),
    lon: round(loc.lon),
    detailLat: round(loc.lat),
    detailLon: round(loc.lon),
    zoom: String(num(config.zoom) ?? d.zoom),
    overlay: config.overlay ?? d.overlay,
    product: config.product ?? d.product,
    level: config.level ?? d.level,
    metricWind: config.metric_wind ?? d.metric_wind,
    metricTemp: config.metric_temp ?? d.metric_temp,
    metricRain: config.metric_rain ?? d.metric_rain,
    marker: (config.marker ?? d.marker) ? "true" : "",
    calendar: "now",
    message: "true",
  });
  return `https://embed.windy.com/embed.html?${params.toString()}`;
}

export function buildWindyOpenUrl(config: WindyCardConfig, loc: LatLon): string {
  const round = rounder(config);
  const zoom = num(config.zoom) ?? WINDY_DEFAULTS.zoom;
  const overlay = config.overlay ?? WINDY_DEFAULTS.overlay;
  return `https://www.windy.com/?${overlay},${round(loc.lat)},${round(loc.lon)},${zoom}`;
}

export function windyHeightPx(config: WindyCardConfig): number {
  const px = num(config.height);
  return px !== undefined && px > 0 ? px : WINDY_DEFAULTS.height;
}
