import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import type { HomeAssistant } from "./ha-types";
import {
  LEVEL_COLOR,
  MET_DEFAULTS,
  activeWarnings,
  conditionIcon,
  gustColor,
  htmlToText,
  isNight,
  parseWarnings,
  startOfDay,
  tempColor,
  toKmh,
  todayFromHourly,
  validateMetConfig,
  warningsInRange,
  warningsUrl,
  type ForecastItem,
  type MetEireannCardConfig,
  type MetWarning,
} from "./card/met-eireann";
import { weatherSvg } from "./card/weather-svg";

/**
 * met-eireann-live-card: met.ie-style hourly strip, day row and warnings.
 *
 *   type: custom:met-eireann-live-card
 *   entity: weather.met_eireann   # any weather entity with hourly forecasts
 *   region: EI04                  # Met Éireann warning region (EI04 = Cork)
 *
 * Forecasts come from Home Assistant (weather/subscribe_forecast, pushed on
 * change). Warnings are fetched from met.ie in the browser (the feed allows
 * cross-origin reads), or read from `warnings_entity` (attribute `warnings`).
 */

export const MET_CARD_TAG = "met-eireann-live-card";

type ForecastType = "hourly" | "daily";
type Unsub = Promise<() => Promise<void>>;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export class MetEireannLiveCard extends LitElement {
  static properties = {
    hass: { attribute: false },
    _hourly: { state: true },
    _daily: { state: true },
    _fetched: { state: true },
    _warnError: { state: true },
  };

  public hass?: HomeAssistant;

  private _config?: MetEireannCardConfig;
  private _hourly?: ForecastItem[];
  private _daily?: ForecastItem[];
  private _fetched: MetWarning[] = [];
  private _warnError?: string;
  private _subs = new Map<ForecastType, { entity: string; unsub: Unsub }>();
  private _timer?: ReturnType<typeof setInterval>;
  private _fetchUrl?: string;

  public static getStubConfig(hass?: HomeAssistant): Record<string, unknown> {
    const entity =
      Object.keys(hass?.states ?? {}).find(
        (id) =>
          id.startsWith("weather.") &&
          /eireann/i.test(String(hass?.states[id]?.attributes?.attribution ?? "")),
      ) ??
      Object.keys(hass?.states ?? {}).find((id) => id.startsWith("weather.")) ??
      "weather.home";
    return { entity, region: "EI04" };
  }

  public setConfig(config: unknown): void {
    const cfg = validateMetConfig(config);
    const entityChanged = cfg.entity !== this._config?.entity;
    this._config = cfg;
    if (entityChanged) {
      this._hourly = undefined;
      this._daily = undefined;
      this._unsubscribeAll();
    }
    this._sync();
  }

  public connectedCallback(): void {
    super.connectedCallback();
    this._sync();
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._unsubscribeAll();
    this._stopTimer();
  }

  protected willUpdate(changed: Map<string, unknown>): void {
    if (changed.has("hass")) this._syncSubscriptions();
  }

  public getCardSize(): number {
    return 7;
  }

  // "auto": in sections views the card takes the height of its content, so an
  // opened warning or a second warning grows the card instead of overflowing it.
  public getGridOptions(): { rows: "auto"; columns: number; min_columns: number } {
    return { rows: "auto", columns: 12, min_columns: 6 };
  }

  // ---------------------------------------------------------------------------
  // Data
  // ---------------------------------------------------------------------------

  private _sync(): void {
    this._syncSubscriptions();
    this._syncWarningsTimer();
  }

  private _wantedTypes(): ForecastType[] {
    const days = Number(this._config?.days ?? MET_DEFAULTS.days);
    return days > 0 ? ["hourly", "daily"] : ["hourly"];
  }

  /** One weather/subscribe_forecast per type, only while connected. */
  private _syncSubscriptions(): void {
    const cfg = this._config;
    const conn = this.hass?.connection;
    if (!cfg || !conn || !this.isConnected) return;
    const wanted = this._wantedTypes();
    for (const [type, sub] of this._subs) {
      if (!wanted.includes(type) || sub.entity !== cfg.entity) this._unsubscribe(type);
    }
    for (const type of wanted) {
      if (this._subs.has(type)) continue;
      const entity = cfg.entity;
      const unsub = conn
        .subscribeMessage<{ forecast?: ForecastItem[] | null }>(
          (msg) => {
            if (this._config?.entity !== entity) return;
            const list = Array.isArray(msg.forecast) ? msg.forecast : [];
            if (type === "hourly") this._hourly = list;
            else this._daily = list;
          },
          { type: "weather/subscribe_forecast", entity_id: entity, forecast_type: type },
        )
        .catch((err: unknown) => {
          console.warn(`[met-eireann-live-card] ${type} forecast subscription failed:`, err);
          if (type === "hourly") this._hourly = [];
          else this._daily = [];
          return async () => {};
        });
      this._subs.set(type, { entity, unsub });
    }
  }

  private _unsubscribe(type: ForecastType): void {
    const sub = this._subs.get(type);
    this._subs.delete(type);
    if (sub) void sub.unsub.then((fn) => fn().catch(() => undefined)).catch(() => undefined);
  }

  private _unsubscribeAll(): void {
    for (const type of [...this._subs.keys()]) this._unsubscribe(type);
  }

  private _syncWarningsTimer(): void {
    const cfg = this._config;
    const url =
      cfg && this.isConnected && cfg.show_warnings !== false ? warningsUrl(cfg) : undefined;
    if (url === this._fetchUrl && (this._timer || !url)) return;
    this._stopTimer();
    this._fetchUrl = url;
    if (!url) return;
    const minutes = Number(cfg?.refresh_minutes ?? MET_DEFAULTS.refresh_minutes) || 10;
    void this._fetchWarnings(url);
    this._timer = setInterval(() => void this._fetchWarnings(url), Math.max(1, minutes) * 60_000);
  }

  private _stopTimer(): void {
    if (this._timer) clearInterval(this._timer);
    this._timer = undefined;
    this._fetchUrl = undefined;
  }

  private async _fetchWarnings(url: string): Promise<void> {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: unknown = await res.json();
      if (url !== this._fetchUrl) return;
      this._fetched = parseWarnings(data);
      this._warnError = undefined;
    } catch (err) {
      if (url !== this._fetchUrl) return;
      // Keep the last good list; only flag that it may be stale.
      this._warnError = `Warnings feed unavailable (${String((err as Error)?.message ?? err)})`;
    }
  }

  private _warnings(now: number): MetWarning[] {
    const cfg = this._config;
    if (!cfg || cfg.show_warnings === false) return [];
    const raw = cfg.warnings_entity
      ? parseWarnings(this.hass?.states?.[cfg.warnings_entity]?.attributes?.warnings)
      : this._fetched;
    return activeWarnings(raw, now, cfg.show_upcoming ?? MET_DEFAULTS.show_upcoming);
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  protected render() {
    const cfg = this._config;
    if (!cfg) return nothing;
    const entity = this.hass?.states?.[cfg.entity];
    if (this.hass && !entity) {
      return html`<ha-card class="message">Entity not found: ${cfg.entity}</ha-card>`;
    }
    const now = Date.now();
    const warnings = this._warnings(now);

    return html`<ha-card>
      ${cfg.title ? html`<h1 class="title">${cfg.title}</h1>` : nothing}
      ${this._renderDays(warnings, now)} ${this._renderHourly(warnings, now)}
      ${cfg.show_warnings === false ? nothing : this._renderWarnings(warnings, now)}
    </ha-card>`;
  }

  private _renderDays(warnings: MetWarning[], now: number): TemplateResult | typeof nothing {
    const days = Number(this._config?.days ?? MET_DEFAULTS.days);
    if (days <= 0 || !this._daily) return nothing;
    const today = startOfDay(now);
    const todayItem = todayFromHourly(this._hourly ?? [], this._daily, now);
    const items = [...(todayItem ? [todayItem] : []), ...this._daily]
      .filter((d) => startOfDay(Date.parse(d.datetime)) >= today)
      .slice(0, days);
    if (!items.length) return nothing;
    return html`<div class="days" style="--days:${items.length}">
      ${items.map((d) => {
        const start = startOfDay(Date.parse(d.datetime));
        const dayWarnings = warningsInRange(warnings, Math.max(start, now), start + DAY_MS);
        const top = dayWarnings[0]?.level;
        const label =
          start === today
            ? "Today"
            : new Date(start).toLocaleDateString(undefined, { weekday: "short" });
        return html`<div class="day" title=${dayWarnings.map((w) => w.headline).join("\n")}>
          <div class="day-name">${label}</div>
          ${weatherSvg(d.condition)}
          <div class="hilo">
            <span class="hi">${fmt(d.temperature)}°</span>
            <span class="lo">${fmt(d.templow)}°</span>
          </div>
          <div class="day-warn">
            ${top
              ? html`<ha-icon icon="mdi:alert" style="color:${LEVEL_COLOR[top]}"></ha-icon
                  >${dayWarnings.length > 1
                    ? html`<span class="count">${dayWarnings.length}</span>`
                    : nothing}`
              : nothing}
          </div>
        </div>`;
      })}
    </div>`;
  }

  private _renderHourly(warnings: MetWarning[], now: number): TemplateResult {
    if (!this._hourly) return html`<div class="placeholder">Loading forecast…</div>`;
    const limit = Number(this._config?.hours ?? 0);
    let items = this._hourly.filter((h) => Date.parse(h.datetime) + HOUR_MS > now);
    if (limit > 0) items = items.slice(0, limit);
    if (!items.length) return html`<div class="placeholder">No hourly forecast available.</div>`;

    const attrs = this.hass?.states?.[this._config?.entity ?? ""]?.attributes ?? {};
    const windUnit = String(attrs.wind_speed_unit ?? "km/h");
    const rainUnit = String(attrs.precipitation_unit ?? "mm");
    const hasProb = items.some((h) => typeof h.precipitation_probability === "number");
    const hasGust = items.some((h) => typeof h.wind_gust_speed === "number");
    const gustColors = this._config?.gust_colors ?? true;
    // Labels sit in their own column beside the scroller (nothing scrolls under them),
    // so both columns share these fixed row heights.
    const rows: Array<[string, number]> = [
      ["Time", 42],
      ["Warnings", 32],
      ["Weather", 36],
      [hasProb ? "Rain %" : `Rain ${rainUnit}`, 30],
      [`Wind ${windUnit}`, 40],
      ...(hasGust ? ([["Gust", 32]] as Array<[string, number]>) : []),
      ["Temp", 34],
    ];
    const rowTemplate = rows.map(([, h]) => `${h}px`).join(" ");

    const cols = items.map((h) => {
      const t = Date.parse(h.datetime);
      const date = new Date(t);
      const hourWarnings = warningsInRange(warnings, t, t + HOUR_MS);
      const level = hourWarnings[0]?.level;
      const newDay = date.getHours() === 0;
      const gustKmh =
        typeof h.wind_gust_speed === "number" ? toKmh(h.wind_gust_speed, windUnit) : undefined;
      const gust = gustColors ? gustColor(gustKmh) : undefined;
      return { h, t, date, level, hourWarnings, newDay, gust };
    });

    return html`<div class="hourly" style="--rows:${rowTemplate}">
      <div class="labels">${rows.map(([label]) => html`<div class="lab">${label}</div>`)}</div>
      <div class="strip-wrap">
        <div class="strip" style="--cols:${cols.length}">
          ${cols.map(
            (c, i) =>
              html`<div class="cell time ${c.newDay ? "newday" : ""}">
                ${c.newDay || i === 0
                  ? html`<span class="dayname"
                      >${c.date.toLocaleDateString(undefined, { weekday: "short" })}</span
                    >`
                  : nothing}
                ${c.date.toLocaleTimeString(undefined, {
                  hour: "2-digit",
                  minute: "2-digit",
                  hourCycle: "h23",
                })}
              </div>`,
          )}
          ${cols.map(
            (c) =>
              html`<div
                class="cell ${c.newDay ? "newday" : ""}"
                title=${c.hourWarnings.map((w) => w.headline).join("\n")}
              >
                ${c.level
                  ? html`<span class="warn-wrap"
                      ><ha-icon
                        class="warn"
                        icon="mdi:alert"
                        style="color:${LEVEL_COLOR[c.level]}"
                      ></ha-icon
                      >${c.hourWarnings.length > 1
                        ? html`<span class="count">${c.hourWarnings.length}</span>`
                        : nothing}</span
                    >`
                  : nothing}
              </div>`,
          )}
          ${cols.map(
            (c) =>
              html`<div class="cell ${c.newDay ? "newday" : ""}">
                <ha-icon
                  class="wx"
                  icon=${conditionIcon(c.h.condition, isNight(c.h, this.hass))}
                  title=${c.h.condition ?? ""}
                ></ha-icon>
              </div>`,
          )}
          ${cols.map(
            (c) =>
              html`<div class="cell small ${c.newDay ? "newday" : ""}">
                ${hasProb ? `${fmt(c.h.precipitation_probability)}%` : fmt(c.h.precipitation, 1)}
              </div>`,
          )}
          ${cols.map(
            (c) =>
              html`<div class="cell ${c.newDay ? "newday" : ""}">
                <div class="wind">
                  ${typeof c.h.wind_bearing === "number"
                    ? html`<ha-icon
                        icon="mdi:navigation"
                        style="transform:rotate(${(c.h.wind_bearing + 180) % 360}deg)"
                      ></ha-icon>`
                    : nothing}
                  <span>${fmt(c.h.wind_speed)}</span>
                </div>
              </div>`,
          )}
          ${hasGust
            ? html`${cols.map(
                (c) =>
                  html`<div class="cell small ${c.newDay ? "newday" : ""}">
                    <span
                      class="gust ${c.gust ? "hot" : ""}"
                      style=${c.gust ? `background:${c.gust}` : ""}
                      >${fmt(c.h.wind_gust_speed)}</span
                    >
                  </div>`,
              )}`
            : nothing}
          ${cols.map(
            (c) =>
              html`<div
                class="cell temp ${c.newDay ? "newday" : ""}"
                style="background:${tempColor(c.h.temperature)}"
              >
                ${fmt(c.h.temperature)}°
              </div>`,
          )}
        </div>
      </div>
    </div>`;
  }

  private _renderWarnings(warnings: MetWarning[], now: number): TemplateResult {
    const open = this._config?.expand_warnings ?? MET_DEFAULTS.expand_warnings;
    return html`<div class="warnings">
      ${warnings.length === 0
        ? html`<div class="none">
            <ha-icon icon="mdi:check-circle-outline"></ha-icon>No active warnings
          </div>`
        : warnings.map(
            (w) =>
              html`<details class="warning" style="--lvl:${LEVEL_COLOR[w.level]}" ?open=${open}>
                <summary>
                  <ha-icon icon="mdi:alert" style="color:${LEVEL_COLOR[w.level]}"></ha-icon>
                  <div class="w-main">
                    <div class="w-head">${w.headline || `${w.level} ${w.type} warning`}</div>
                    <div class="w-time">
                      ${w.onset > now ? "From" : "Until"}
                      ${w.onset > now
                        ? `${fmtTime(w.onset)} → ${fmtTime(w.expiry)}`
                        : fmtTime(w.expiry)}
                    </div>
                  </div>
                  <ha-icon class="chev" icon="mdi:chevron-down"></ha-icon>
                </summary>
                <div class="w-desc">${htmlToText(w.description)}</div>
              </details>`,
          )}
      ${this._warnError ? html`<div class="err">${this._warnError}</div>` : nothing}
      <div class="attr">Data: Met Éireann</div>
    </div>`;
  }

  static styles = css`
    :host {
      display: block;
      --met-tile-bg: var(--met-tile-background, rgba(127, 127, 127, 0.12));
      --met-label-bg: var(--met-label-background, rgba(127, 127, 127, 0.1));
    }
    ha-card {
      height: auto;
      overflow: hidden;
      padding-bottom: 8px;
    }
    ha-card.message {
      padding: 16px;
      color: var(--secondary-text-color);
    }
    .title {
      margin: 0;
      padding: 12px 16px 4px;
      font-size: var(--ha-card-header-font-size, 20px);
      font-weight: 500;
    }
    .placeholder {
      padding: 16px;
      color: var(--secondary-text-color);
    }
    .days {
      display: grid;
      grid-template-columns: repeat(var(--days), minmax(68px, 1fr));
      gap: 6px;
      padding: 8px 8px 4px;
      overflow-x: auto;
      scrollbar-width: thin;
    }
    .day {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2px;
      padding: 6px 2px 4px;
      border-radius: 10px;
      background: var(--met-tile-bg);
    }
    .day-name {
      font-weight: 600;
      font-size: 13px;
    }
    .wx-svg {
      width: 44px;
      height: 44px;
      display: block;
    }
    .hilo {
      font-size: 13px;
      white-space: nowrap;
    }
    .hi {
      font-weight: 600;
    }
    .lo {
      color: var(--secondary-text-color);
      margin-left: 4px;
    }
    .day-warn {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 2px;
      height: 20px;
    }
    .day-warn ha-icon {
      --mdc-icon-size: 18px;
      display: block;
    }
    .count {
      font-size: 10px;
      font-weight: 700;
      line-height: 1;
      padding: 2px 4px;
      border-radius: 8px;
      background: rgba(127, 127, 127, 0.35);
    }
    .hourly {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      margin: 4px 8px 0;
    }
    .labels,
    .strip {
      display: grid;
      grid-template-rows: var(--rows);
    }
    .strip-wrap {
      overflow-x: auto;
      -webkit-overflow-scrolling: touch;
      scrollbar-width: thin;
    }
    .strip {
      grid-template-columns: repeat(var(--cols), minmax(48px, 1fr));
      width: max-content;
      min-width: 100%;
      font-size: 13px;
    }
    .lab {
      display: flex;
      align-items: center;
      padding: 0 10px 0 6px;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
      background: var(--met-label-bg);
      color: var(--primary-text-color);
      border-right: 1px solid var(--divider-color);
      border-bottom: 1px solid var(--divider-color);
      box-sizing: border-box;
    }
    .labels .lab:first-child {
      border-top-left-radius: 8px;
    }
    .labels .lab:last-child {
      border-bottom-left-radius: 8px;
      border-bottom: 0;
    }
    .cell {
      display: flex;
      align-items: center;
      justify-content: center;
      border-bottom: 1px solid var(--divider-color);
      text-align: center;
      box-sizing: border-box;
    }
    .cell.newday {
      box-shadow: inset 2px 0 0 var(--primary-color);
    }
    .cell.time {
      flex-direction: column;
      font-weight: 600;
      font-size: 12px;
      line-height: 1.15;
    }
    .dayname {
      font-size: 10px;
      font-weight: 400;
      color: var(--secondary-text-color);
      text-transform: uppercase;
    }
    .cell.small {
      font-size: 12px;
      color: var(--secondary-text-color);
    }
    ha-icon {
      display: block;
    }
    .wx {
      --mdc-icon-size: 26px;
    }
    .warn-wrap {
      display: inline-flex;
      align-items: center;
      gap: 1px;
    }
    .warn {
      --mdc-icon-size: 18px;
    }
    .wind {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 1px;
      line-height: 1;
    }
    .wind ha-icon {
      --mdc-icon-size: 16px;
      color: var(--secondary-text-color);
    }
    .gust {
      display: inline-block;
      min-width: 24px;
      padding: 2px 4px;
      border-radius: 6px;
      line-height: 1.1;
    }
    .gust.hot {
      color: #111;
      font-weight: 700;
    }
    .cell.temp {
      color: #fff;
      font-weight: 600;
      text-shadow: 0 1px 1px rgba(0, 0, 0, 0.35);
      border-bottom: 0;
    }
    .warnings {
      padding: 8px 8px 0;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .none {
      display: flex;
      align-items: center;
      gap: 6px;
      color: var(--secondary-text-color);
      font-size: 13px;
      padding: 4px;
    }
    .none ha-icon {
      --mdc-icon-size: 18px;
      color: var(--success-color, #4caf50);
    }
    .warning {
      border-left: 4px solid var(--lvl);
      border-radius: 8px;
      background: var(--met-tile-bg);
      padding: 6px 8px;
    }
    .warning summary {
      display: flex;
      align-items: center;
      gap: 10px;
      cursor: pointer;
      list-style: none;
    }
    .warning summary::-webkit-details-marker {
      display: none;
    }
    .w-main {
      flex: 1;
      min-width: 0;
    }
    .w-head {
      font-weight: 600;
      font-size: 14px;
    }
    .w-time {
      font-size: 12px;
      color: var(--secondary-text-color);
    }
    .chev {
      --mdc-icon-size: 20px;
      color: var(--secondary-text-color);
      transition: transform 0.2s;
    }
    .warning[open] .chev {
      transform: rotate(180deg);
    }
    .w-desc {
      white-space: pre-line;
      font-size: 13px;
      padding: 6px 0 2px 34px;
    }
    .err {
      font-size: 12px;
      color: var(--warning-color, #ffa600);
    }
    .attr {
      font-size: 11px;
      color: var(--secondary-text-color);
      text-align: right;
    }
  `;
}

function fmt(value: number | undefined, digits = 0): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "–";
  return digits > 0 ? value.toFixed(digits) : String(Math.round(value));
}

function fmtTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

if (!customElements.get(MET_CARD_TAG)) {
  customElements.define(MET_CARD_TAG, MetEireannLiveCard);
}
