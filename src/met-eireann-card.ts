import { LitElement, css, html, nothing, svg, type TemplateResult } from "lit";
import type { HomeAssistant } from "./ha-types";
import {
  LEVEL_COLOR,
  MET_DEFAULTS,
  activeWarnings,
  endOfDay,
  gustColor,
  htmlToText,
  isNight,
  parseWarnings,
  rainAlpha,
  startOfDay,
  tempColor,
  toCelsius,
  toKmh,
  todayFromHourly,
  validateMetConfig,
  warningsInRange,
  warningsFromFeed,
  warningsUrl,
  windColor,
  type ForecastItem,
  type MetEireannCardConfig,
  type MetWarning,
} from "./card/met-eireann";
import { mergeDayHours, openMeteoUrl, parseOpenMeteo } from "./card/open-meteo";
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
 * Tapping a day or an hour opens that day's hourly forecast; hours the entity does
 * not cover are fetched from Open-Meteo at that moment (`extra_hours: none` = never).
 */

export const MET_CARD_TAG = "met-eireann-live-card";

type ForecastType = "hourly" | "daily";
type Unsub = Promise<() => Promise<void>>;

const HOUR_MS = 3_600_000;
const EXTRA_TTL_MS = 30 * 60_000;

/** Open-Meteo answers by URL, shared by all cards on the page. */
const extraCache = new Map<string, { at: number; items: ForecastItem[] }>();

export class MetEireannLiveCard extends LitElement {
  static properties = {
    hass: { attribute: false },
    _hourly: { state: true },
    _daily: { state: true },
    _fetched: { state: true },
    _warnError: { state: true },
    _day: { state: true },
    _extra: { state: true },
    _extraState: { state: true },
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
  /** Local midnight of the day shown in the pop-up. */
  private _day?: number;
  private _extra: ForecastItem[] = [];
  private _extraState: "idle" | "loading" | "error" = "idle";
  private _lightText = true;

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
    this._day = undefined;
  }

  protected willUpdate(changed: Map<string, unknown>): void {
    if (changed.has("hass")) this._syncSubscriptions();
  }

  protected updated(): void {
    const dialog = this.renderRoot.querySelector("dialog");
    if (dialog && !dialog.open && this.isConnected) dialog.showModal();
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
      const warnings = warningsFromFeed(res.status, await res.text());
      if (url !== this._fetchUrl) return;
      this._fetched = warnings;
      this._warnError = undefined;
    } catch (err) {
      if (url !== this._fetchUrl) return;
      // Keep the last good list; only flag that it may be stale.
      this._warnError = `Warnings feed unavailable (${String((err as Error)?.message ?? err)})`;
    }
  }

  // ---------------------------------------------------------------------------
  // Day pop-up
  // ---------------------------------------------------------------------------

  private _popupOn(): boolean {
    return this._config?.day_popup !== false;
  }

  private _openDay(ms: number): void {
    if (!this._popupOn()) return;
    // The card may sit on a glass theme, so the pop-up picks its own solid
    // background to suit the text colour in use.
    const rgb =
      getComputedStyle(this)
        .color.match(/[\d.]+/g)
        ?.map(Number) ?? [];
    this._lightText = rgb.length < 3 || rgb[0] * 0.3 + rgb[1] * 0.59 + rgb[2] * 0.11 > 128;
    this._day = startOfDay(ms);
    const { missing } = mergeDayHours(
      this._hourly ?? [],
      [],
      this._day,
      endOfDay(this._day),
      Date.now(),
    );
    if (missing > 0) void this._loadExtra();
  }

  private _closeDay = (): void => {
    this._day = undefined;
  };

  private _onStripClick(ev: Event): void {
    const cell = (ev.target as Element | null)?.closest?.("[data-t]");
    const t = Number(cell?.getAttribute("data-t"));
    if (t) this._openDay(t);
  }

  private async _loadExtra(): Promise<void> {
    const cfg = this._config;
    if (!cfg || cfg.extra_hours === "none") return;
    const { latitude, longitude } = this.hass?.config ?? {};
    if (typeof latitude !== "number" || typeof longitude !== "number") {
      this._extraState = "error";
      return;
    }
    const attrs = this.hass?.states?.[cfg.entity]?.attributes ?? {};
    const url = openMeteoUrl(latitude, longitude, Number(cfg.days ?? MET_DEFAULTS.days) + 2, {
      temperature: attrs.temperature_unit,
      wind: attrs.wind_speed_unit,
      rain: attrs.precipitation_unit,
    });
    const cached = extraCache.get(url);
    if (cached && Date.now() - cached.at < EXTRA_TTL_MS) {
      this._extra = cached.items;
      this._extraState = "idle";
      return;
    }
    if (this._extraState === "loading") return;
    this._extraState = "loading";
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(10_000),
        referrerPolicy: "no-referrer",
        credentials: "omit",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const items = parseOpenMeteo(await res.json());
      extraCache.set(url, { at: Date.now(), items });
      this._extra = items;
      this._extraState = "idle";
    } catch (err) {
      console.warn("[met-eireann-live-card] Open-Meteo forecast failed:", err);
      this._extraState = "error";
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
      </ha-card>
      ${this._day === undefined ? nothing : this._renderDialog(this._day, warnings, now)}`;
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
    const unit = this._tempUnit();
    return html`<div class="days" style="--days:${items.length}">
      ${items.map((d) => {
        const start = startOfDay(Date.parse(d.datetime));
        const dayWarnings = warningsInRange(warnings, Math.max(start, now), endOfDay(start));
        const top = dayWarnings[0]?.level;
        const label =
          start === today
            ? "Today"
            : new Date(start).toLocaleDateString(undefined, { weekday: "short" });
        const hi = toCelsius(d.temperature, unit);
        const lo = toCelsius(d.templow, unit);
        return html`<button
          class="day"
          type="button"
          ?disabled=${!this._popupOn()}
          style="background-image:linear-gradient(${tempColor(hi, 0.42)}, ${tempColor(
            lo ?? hi,
            0.12,
          )})"
          title=${dayWarnings.map((w) => w.headline).join("\n")}
          @click=${() => this._openDay(start)}
        >
          <div class="day-name">${label}</div>
          ${weatherSvg(d.condition)}
          <div class="hilo">
            <span class="hi" style="--c:${tempColor(hi)}">${fmt(d.temperature)}°</span>
            <span class="lo" style="--c:${tempColor(lo)}">${fmt(d.templow)}°</span>
          </div>
          <div class="day-warn">
            ${top
              ? html`<ha-icon icon="mdi:alert" style="color:${LEVEL_COLOR[top]}"></ha-icon
                  >${dayWarnings.length > 1
                    ? html`<span class="count">${dayWarnings.length}</span>`
                    : nothing}`
              : nothing}
          </div>
        </button>`;
      })}
    </div>`;
  }

  private _renderHourly(warnings: MetWarning[], now: number): TemplateResult {
    if (!this._hourly) return html`<div class="placeholder">Loading forecast…</div>`;
    const limit = Number(this._config?.hours ?? 0);
    let items = this._hourly.filter((h) => Date.parse(h.datetime) + HOUR_MS > now);
    if (limit > 0) items = items.slice(0, limit);
    if (!items.length) return html`<div class="placeholder">No hourly forecast available.</div>`;
    return this._renderStrip(items, warnings);
  }

  private _tempUnit(): string | undefined {
    const unit = this.hass?.states?.[this._config?.entity ?? ""]?.attributes?.temperature_unit;
    return typeof unit === "string" ? unit : undefined;
  }

  /** The hourly table. `splitAt`: index of the first hour from another source (pop-up). */
  private _renderStrip(
    items: ForecastItem[],
    warnings: MetWarning[],
    splitAt = -1,
  ): TemplateResult {
    const tempUnit = this._tempUnit();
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

    const cols = items.map((h, i) => {
      const t = Date.parse(h.datetime);
      const date = new Date(t);
      const hourWarnings = warningsInRange(warnings, t, t + HOUR_MS);
      const level = hourWarnings[0]?.level;
      const newDay = date.getHours() === 0 && i > 0;
      const edge = `${newDay ? "newday" : ""} ${i === splitAt && i > 0 ? "split" : ""}`;
      const windKmh = typeof h.wind_speed === "number" ? toKmh(h.wind_speed, windUnit) : undefined;
      const rain = hasProb
        ? ((h.precipitation_probability ?? 0) / 100) * 0.9
        : rainAlpha(
            typeof h.precipitation === "number"
              ? h.precipitation * (rainUnit === "in" ? 25.4 : 1)
              : undefined,
          );
      const gustKmh =
        typeof h.wind_gust_speed === "number" ? toKmh(h.wind_gust_speed, windUnit) : undefined;
      const gust = gustColors ? gustColor(gustKmh) : undefined;
      return {
        h,
        t,
        date,
        level,
        hourWarnings,
        newDay,
        edge,
        gust,
        rain,
        wind: windColor(windKmh),
      };
    });

    return html`<div class="hourly" style="--rows:${rowTemplate}">
      <div class="labels">${rows.map(([label]) => html`<div class="lab">${label}</div>`)}</div>
      <div class="strip-wrap">
        <div
          class="strip ${splitAt === -1 && this._popupOn() ? "tap" : ""}"
          style="--cols:${cols.length}"
          @click=${(ev: Event) => splitAt === -1 && this._onStripClick(ev)}
        >
          ${cols.map(
            (c, i) =>
              html`<div class="cell time ${c.edge}" data-t=${c.t}>
                ${c.newDay || i === 0
                  ? html`<span class="dayname"
                      >${c.date.toLocaleDateString(undefined, { weekday: "short" })}</span
                    >`
                  : nothing}
                ${fmtHour(c.t)}
              </div>`,
          )}
          ${cols.map(
            (c) =>
              html`<div
                class="cell ${c.edge}"
                data-t=${c.t}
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
              html`<div class="cell ${c.edge}" data-t=${c.t}>
                <span class="wx" title=${c.h.condition ?? ""}
                  >${weatherSvg(c.h.condition, isNight(c.h, this.hass))}</span
                >
              </div>`,
          )}
          ${cols.map(
            (c) =>
              html`<div class="cell small ${c.edge}" data-t=${c.t}>
                <span
                  class="rain ${c.rain > 0 ? "wet" : ""} ${c.rain > 0.55 ? "heavy" : ""}"
                  style=${c.rain > 0 ? `background:rgba(38,132,255,${c.rain})` : ""}
                  >${hasProb
                    ? `${fmt(c.h.precipitation_probability)}%`
                    : fmt(c.h.precipitation, 1)}</span
                >
              </div>`,
          )}
          ${cols.map(
            (c) =>
              html`<div class="cell ${c.edge}" data-t=${c.t}>
                <div class="wind" style=${c.wind ? `--c:${c.wind}` : ""}>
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
                  html`<div class="cell small ${c.edge}" data-t=${c.t}>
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
                class="cell temp ${c.edge}"
                data-t=${c.t}
                style="background:${tempColor(toCelsius(c.h.temperature, tempUnit))}"
              >
                ${fmt(c.h.temperature)}°
              </div>`,
          )}
        </div>
      </div>
    </div>`;
  }

  private _renderDialog(day: number, warnings: MetWarning[], now: number): TemplateResult {
    const { items, extraCount, missing } = mergeDayHours(
      this._hourly ?? [],
      this._config?.extra_hours === "none" ? [] : this._extra,
      day,
      endOfDay(day),
      now,
    );
    const own = items.length - extraCount;
    const attrs = this.hass?.states?.[this._config?.entity ?? ""]?.attributes ?? {};
    const nums = (key: "temperature" | "precipitation" | "wind_gust_speed") =>
      items.map((h) => h[key]).filter((v): v is number => typeof v === "number");
    const temps = nums("temperature");
    const rain = nums("precipitation");
    const gusts = nums("wind_gust_speed");
    const unit = this._tempUnit();
    const source =
      extraCount === 0
        ? "Data: Met Éireann"
        : own === 0
          ? "Data: Open-Meteo.com (CC BY 4.0)"
          : `Data: Met Éireann until ${fmtHour(
              Date.parse(items[own]?.datetime ?? ""),
            )}, then Open-Meteo.com (CC BY 4.0)`;
    const title = new Date(day).toLocaleDateString(undefined, {
      weekday: "long",
      day: "numeric",
      month: "long",
    });

    return html`<dialog
      class=${this._lightText ? "dark" : "light"}
      aria-label=${title}
      @close=${this._closeDay}
      @click=${(ev: Event) => {
        if (ev.target === ev.currentTarget) (ev.currentTarget as HTMLDialogElement).close();
      }}
    >
      <div class="dlg">
        <div class="dlg-head">
          <div class="dlg-title">
            ${title}
            ${startOfDay(now) === day ? html`<span class="dlg-sub">rest of today</span>` : nothing}
          </div>
          <button class="x" type="button" aria-label="Close" @click=${this._closeDay}>
            <ha-icon icon="mdi:close"></ha-icon>
          </button>
        </div>
        ${items.length
          ? html`<div class="chips">
                ${temps.length
                  ? html`<span
                      class="chip"
                      style="--c:${tempColor(toCelsius(Math.max(...temps), unit))}"
                      >${fmt(Math.max(...temps))}° / ${fmt(Math.min(...temps))}°</span
                    >`
                  : nothing}
                ${rain.length
                  ? html`<span class="chip" style="--c:#2684ff"
                      >Rain
                      ${fmt(
                        rain.reduce((a, b) => a + b, 0),
                        1,
                      )}
                      ${attrs.precipitation_unit ?? "mm"}</span
                    >`
                  : nothing}
                ${gusts.length
                  ? html`<span
                      class="chip"
                      style="--c:${gustColor(
                        toKmh(Math.max(...gusts), String(attrs.wind_speed_unit ?? "km/h")),
                      ) ?? "#3fc6d0"}"
                      >Gusts ${fmt(Math.max(...gusts))} ${attrs.wind_speed_unit ?? "km/h"}</span
                    >`
                  : nothing}
              </div>
              ${this._renderCurve(items)}
              ${this._renderStrip(items, warnings, extraCount > 0 ? own : items.length)}`
          : this._extraState === "loading"
            ? nothing
            : html`<div class="placeholder">No hourly forecast for this day.</div>`}
        ${missing > 0 && this._extraState === "loading"
          ? html`<div class="note">Loading more hours…</div>`
          : nothing}
        ${missing > 0 && this._extraState === "error"
          ? html`<div class="note err">Open-Meteo unavailable: some hours are missing.</div>`
          : nothing}
        ${items.length ? html`<div class="attr">${source}</div>` : nothing}
      </div>
    </dialog>`;
  }

  /** Whole-day overview: temperature curve over rain bars. Labels are HTML so they never stretch. */
  private _renderCurve(items: ForecastItem[]): TemplateResult | typeof nothing {
    const pts = items.filter((h) => typeof h.temperature === "number");
    const n = pts.length;
    if (n < 3) return nothing;
    const unit = this._tempUnit();
    const temps = pts.map((h) => h.temperature as number);
    const lo = Math.min(...temps);
    const span = Math.max(4, Math.max(...temps) - lo);
    const perMm = this.hass?.states?.[this._config?.entity ?? ""]?.attributes?.precipitation_unit;
    const wettest = Math.max(perMm === "in" ? 0.08 : 2, ...pts.map((h) => h.precipitation ?? 0));
    const x = (i: number) => ((i + 0.5) / n) * 100;
    const y = (t: number) => 62 - ((t - lo) / span) * 40;
    const line = temps
      .map((t, i) => `${i ? "L" : "M"}${x(i).toFixed(2)} ${y(t).toFixed(2)}`)
      .join("");
    const step = n > 16 ? 3 : n > 8 ? 2 : 1;
    const color = (i: number) => tempColor(toCelsius(temps[i], unit));
    return html`<div class="curve">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="tc" gradientUnits="userSpaceOnUse" x1="0" x2="100" y1="0" y2="0">
            ${temps.map((_t, i) => svg`<stop offset="${x(i)}%" stop-color=${color(i)} />`)}
          </linearGradient>
        </defs>
        ${pts.map((h, i) => {
          const height = ((h.precipitation ?? 0) / wettest) * 38;
          return height > 0
            ? svg`<rect x=${x(i) - 38 / n} y=${100 - height} width=${76 / n} height=${height} fill="#2684ff" opacity="0.75" />`
            : nothing;
        })}
        <path d="${line}L${x(n - 1)} 100L${x(0)} 100z" fill="url(#tc)" opacity="0.18" />
        <path
          d=${line}
          fill="none"
          stroke="url(#tc)"
          stroke-width="3"
          stroke-linejoin="round"
          stroke-linecap="round"
          vector-effect="non-scaling-stroke"
        />
      </svg>
      ${pts.map((h, i) =>
        i % step === 0
          ? html`<span class="t" style="left:${x(i)}%;top:${y(temps[i])}%">${fmt(temps[i])}°</span>
              <span class="hr" style="left:${x(i)}%"
                >${fmtHour(Date.parse(h.datetime)).slice(0, 2)}</span
              >`
          : nothing,
      )}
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
      border: 0;
      margin: 0;
      font: inherit;
      color: var(--primary-text-color);
      background-color: var(--met-tile-bg);
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
    }
    .day:disabled {
      cursor: default;
    }
    .day:focus-visible,
    .x:focus-visible {
      outline: 2px solid var(--primary-color);
      outline-offset: -2px;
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
    /* Coloured text is mixed with the text colour, so it stays readable on light and dark. */
    .hi {
      font-weight: 700;
      color: color-mix(in srgb, var(--c) 45%, var(--primary-text-color));
    }
    .lo {
      color: color-mix(in srgb, var(--c) 55%, var(--primary-text-color));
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
    .strip.tap {
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
    }
    .cell.split {
      border-left: 2px dashed var(--secondary-text-color);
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
    .wx .wx-svg {
      width: 34px;
      height: 34px;
    }
    .rain {
      min-width: 26px;
      padding: 3px 4px;
      border-radius: 6px;
      line-height: 1.1;
      opacity: 0.7;
    }
    .rain.wet {
      opacity: 1;
      font-weight: 600;
      color: var(--primary-text-color);
    }
    .rain.heavy {
      color: #fff;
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
      font-weight: 600;
      color: color-mix(in srgb, var(--c, currentColor) 70%, var(--primary-text-color));
    }
    .wind ha-icon {
      --mdc-icon-size: 18px;
      color: var(--c, var(--secondary-text-color));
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
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.55);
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
    dialog {
      width: min(680px, calc(100vw - 24px));
      max-width: none;
      max-height: calc(100dvh - 48px);
      padding: 0;
      border: 1px solid var(--divider-color);
      border-radius: 20px;
      color: var(--primary-text-color);
      overflow: auto;
      overscroll-behavior: contain;
      box-shadow: 0 16px 48px rgba(0, 0, 0, 0.5);
    }
    dialog.dark {
      background: var(--met-dialog-background, linear-gradient(#2a2360, #1c2c50));
    }
    dialog.light {
      background: var(--met-dialog-background, #fff);
    }
    dialog::backdrop {
      background: rgba(0, 0, 0, 0.55);
    }
    .dlg {
      padding: 12px 8px 14px;
    }
    .dlg-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 0 4px 8px;
    }
    .dlg-title {
      font-size: 18px;
      font-weight: 600;
    }
    .dlg-sub {
      font-size: 12px;
      font-weight: 400;
      color: var(--secondary-text-color);
      margin-left: 6px;
    }
    .x {
      display: grid;
      place-items: center;
      width: 44px;
      height: 44px;
      border: 0;
      border-radius: 50%;
      background: none;
      color: inherit;
      cursor: pointer;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding: 0 8px 6px;
    }
    .chip {
      padding: 4px 10px;
      border-radius: 12px;
      font-size: 13px;
      font-weight: 600;
      background: color-mix(in srgb, var(--c) 32%, transparent);
    }
    .curve {
      position: relative;
      height: 150px;
      margin: 4px 8px 28px;
    }
    .curve svg {
      display: block;
      width: 100%;
      height: 100%;
      border-bottom: 1px solid var(--divider-color);
    }
    .curve span {
      position: absolute;
      transform: translateX(-50%);
      font-size: 12px;
    }
    .curve .t {
      margin-top: -22px;
      font-weight: 600;
    }
    .curve .hr {
      top: 100%;
      padding-top: 4px;
      color: var(--secondary-text-color);
    }
    .note {
      padding: 8px;
      font-size: 13px;
      color: var(--secondary-text-color);
    }
    .dlg .attr {
      padding: 8px 8px 0;
    }
  `;
}

function fmt(value: number | undefined, digits = 0): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "–";
  return digits > 0 ? value.toFixed(digits) : String(Math.round(value));
}

function fmtHour(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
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
