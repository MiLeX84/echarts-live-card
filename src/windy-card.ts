import { LitElement, css, html, nothing } from "lit";
import { keyed } from "lit/directives/keyed.js";
import type { HomeAssistant } from "./ha-types";
import {
  buildWindyEmbedUrl,
  buildWindyOpenUrl,
  resolveLocation,
  validateWindyConfig,
  windyHeightPx,
  type WindyCardConfig,
} from "./card/windy-url";

/**
 * windy-live-card: the free Windy.com embed map with a reset button and a lock.
 *
 *   type: custom:windy-live-card
 *   location: zone.home        # or latitude/longitude
 *   zoom: 7
 *   overlay: wind
 *   metric_wind: km/h
 *
 * The map runs on windy.com (cross-origin), so the card cannot move it. Reset
 * re-creates the iframe with the configured URL, which returns position, zoom
 * and the timeline to their start. Locked, a see-through layer covers the map
 * so touch scrolling moves the page instead of the map.
 */

export const WINDY_CARD_TAG = "windy-live-card";

export class WindyLiveCard extends LitElement {
  static properties = {
    hass: { attribute: false },
    layout: { attribute: false },
    _locked: { state: true },
    _frameKey: { state: true },
    _url: { state: true },
  };

  public hass?: HomeAssistant;
  // "grid" in sections views: fill the rows HA gives the card.
  public layout?: string;

  private _config?: WindyCardConfig;
  private _locked = true;
  private _frameKey = 0;
  private _url?: string;
  private _openUrl?: string;
  private _autoTimer?: ReturnType<typeof setTimeout>;

  public static getStubConfig(): Record<string, unknown> {
    return { location: "zone.home", zoom: 7, overlay: "wind" };
  }

  public setConfig(config: unknown): void {
    this._config = validateWindyConfig(config);
    this._locked = this._config.locked ?? true;
    this._url = undefined;
    this._updateUrl();
  }

  protected willUpdate(changed: Map<string, unknown>): void {
    if (changed.has("hass")) this._updateUrl();
  }

  private _updateUrl(): void {
    if (!this._config) return;
    const loc = resolveLocation(this._config, this.hass);
    if (!loc) return;
    const url = buildWindyEmbedUrl(this._config, loc);
    // Only a real change (config or home zone moved) reloads the map.
    if (url !== this._url) {
      this._url = url;
      this._openUrl = buildWindyOpenUrl(this._config, loc);
    }
  }

  public getCardSize(): number {
    return Math.ceil(windyHeightPx(this._config ?? { type: "" }) / 50);
  }

  public getGridOptions(): { rows: number; columns: number; min_rows: number } {
    const rows = Math.max(4, Math.round((windyHeightPx(this._config ?? { type: "" }) + 8) / 64));
    return { rows, columns: 12, min_rows: 4 };
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._clearAutoTimer();
  }

  private _clearAutoTimer(): void {
    if (this._autoTimer) clearTimeout(this._autoTimer);
    this._autoTimer = undefined;
  }

  private _reset(): void {
    this._frameKey += 1;
    this._locked = this._config?.locked ?? true;
    this._clearAutoTimer();
  }

  private _toggleLock(): void {
    this._locked = !this._locked;
    this._clearAutoTimer();
    const minutes = Number(this._config?.auto_reset_minutes ?? 0);
    if (!this._locked && Number.isFinite(minutes) && minutes > 0) {
      this._autoTimer = setTimeout(() => this._reset(), minutes * 60_000);
    }
  }

  protected render() {
    if (!this._config) return nothing;
    const grid = this.layout === "grid";
    const style = grid ? "" : `height:${windyHeightPx(this._config)}px`;

    if (!this._url) {
      return html`<ha-card class="message" style=${style}>
        Location not found: set latitude/longitude or a location entity with coordinates.
      </ha-card>`;
    }

    return html`<ha-card style=${style}>
      ${keyed(
        this._frameKey,
        html`<iframe
          src=${this._url}
          title="Windy map"
          loading="lazy"
          referrerpolicy="strict-origin-when-cross-origin"
          allow="fullscreen"
        ></iframe>`,
      )}
      ${this._locked ? html`<div class="shield" @dblclick=${this._toggleLock}></div>` : nothing}
      <div class="toolbar">
        <button
          class=${this._locked ? "" : "active"}
          title=${this._locked ? "Unlock map" : "Lock map"}
          aria-label=${this._locked ? "Unlock map" : "Lock map"}
          @click=${this._toggleLock}
        >
          <ha-icon icon=${this._locked ? "mdi:lock" : "mdi:lock-open-variant"}></ha-icon>
        </button>
        <button title="Reset map" aria-label="Reset map" @click=${this._reset}>
          <ha-icon icon="mdi:crosshairs-gps"></ha-icon>
        </button>
        ${this._config.show_open_link && this._openUrl
          ? html`<a
              class="button"
              href=${this._openUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Open on windy.com"
              aria-label="Open on windy.com"
              ><ha-icon icon="mdi:open-in-new"></ha-icon
            ></a>`
          : nothing}
      </div>
    </ha-card>`;
  }

  static styles = css`
    :host {
      display: block;
      height: 100%;
    }
    ha-card {
      display: block;
      position: relative;
      height: 100%;
      min-height: 200px;
      overflow: hidden;
    }
    ha-card.message {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      text-align: center;
      color: var(--secondary-text-color);
    }
    iframe {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      border: 0;
    }
    .shield {
      position: absolute;
      inset: 0;
      background: transparent;
      touch-action: pan-x pan-y;
      cursor: default;
    }
    .toolbar {
      position: absolute;
      top: 50%;
      right: 8px;
      transform: translateY(-50%);
      display: flex;
      flex-direction: column;
      gap: 8px;
      z-index: 2;
    }
    button,
    .button {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 40px;
      height: 40px;
      padding: 0;
      border: 1px solid rgba(255, 255, 255, 0.25);
      border-radius: 50%;
      background: rgba(20, 22, 40, 0.72);
      color: #fff;
      cursor: pointer;
      -webkit-backdrop-filter: blur(6px);
      backdrop-filter: blur(6px);
      -webkit-tap-highlight-color: transparent;
    }
    button.active {
      background: var(--warning-color, #ffa600);
      color: #000;
    }
    ha-icon {
      --mdc-icon-size: 22px;
    }
  `;
}

if (!customElements.get(WINDY_CARD_TAG)) {
  customElements.define(WINDY_CARD_TAG, WindyLiveCard);
}
