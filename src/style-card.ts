import { LitElement, css, html, nothing } from "lit";
import type { HomeAssistant, LovelaceCardConfig } from "./ha-types";
import {
  applyCardVariables,
  cardStyleVariables,
  validateStyleCardConfig,
  type LiveStyleCardConfig,
} from "./card/style-vars";

/**
 * live-style-card: wraps any Lovelace card and styles it through CSS custom
 * properties only (frameless / variables). No internals of the inner card are
 * touched, so it keeps working across Home Assistant frontend updates.
 *
 *   type: custom:live-style-card
 *   frameless: true
 *   variables:
 *     --mush-card-primary-font-size: 18px
 *   card:
 *     type: picture-elements
 *     ...
 */

export const STYLE_CARD_TAG = "live-style-card";

type InnerCard = HTMLElement & {
  hass?: HomeAssistant;
  setConfig?(config: LovelaceCardConfig): void;
  getCardSize?(): number | Promise<number>;
  getGridOptions?(): Record<string, unknown>;
  getLayoutOptions?(): Record<string, unknown>;
  preview?: boolean;
  editMode?: boolean;
  layout?: string;
  isPanel?: boolean;
};

type CardHelpers = {
  createCardElement(config: LovelaceCardConfig): InnerCard;
};

export class LiveStyleCard extends LitElement {
  static properties = {
    hass: { attribute: false },
    preview: { type: Boolean },
    editMode: { attribute: false },
    layout: { attribute: false },
    _card: { state: true },
  };

  public hass?: HomeAssistant;
  public preview = false;
  public editMode = false;
  // Set by HA's hui-card ("grid" in sections views); cards such as logbook use it to fill their rows.
  public layout?: string;

  private _config?: LiveStyleCardConfig;
  private _card?: InnerCard;
  private _appliedVars: Record<string, string> = {};
  private _buildId = 0;

  public static getStubConfig(): Record<string, unknown> {
    return {
      frameless: true,
      card: { type: "markdown", content: "Wrapped card" },
    };
  }

  public setConfig(config: LovelaceCardConfig): void {
    const cfg = validateStyleCardConfig(config);
    const innerChanged = JSON.stringify(cfg.card) !== JSON.stringify(this._config?.card);
    this._config = cfg;
    this._appliedVars = applyCardVariables(this, cardStyleVariables(cfg), this._appliedVars);
    if (innerChanged || !this._card) void this._build();
  }

  private async _build(): Promise<void> {
    const cfg = this._config;
    if (!cfg) return;
    const id = ++this._buildId;
    let el: InnerCard;
    try {
      el = await createCard(cfg.card);
    } catch (err) {
      el = errorCard(String((err as Error)?.message ?? err), cfg.card);
    }
    if (id !== this._buildId) return;
    if (this.hass) el.hass = this.hass;
    el.preview = this.preview;
    el.editMode = this.editMode;
    if (this.layout !== undefined) {
      el.layout = this.layout;
      el.isPanel = this.layout === "panel";
    }
    // HA asks a card to be rebuilt (e.g. a custom card loaded late) with ll-rebuild
    el.addEventListener(
      "ll-rebuild",
      (ev: Event) => {
        ev.stopPropagation();
        void this._build();
      },
      { once: true },
    );
    this._card = el;
  }

  protected updated(changed: Map<string, unknown>): void {
    if (!this._card) return;
    if (changed.has("hass") && this.hass) this._card.hass = this.hass;
    if (changed.has("preview")) this._card.preview = this.preview;
    if (changed.has("editMode")) this._card.editMode = this.editMode;
    if (changed.has("layout")) {
      this._card.layout = this.layout;
      this._card.isPanel = this.layout === "panel";
    }
  }

  public async getCardSize(): Promise<number> {
    if (!this._card?.getCardSize) return 1;
    try {
      return await this._card.getCardSize();
    } catch {
      return 1;
    }
  }

  public getGridOptions(): Record<string, unknown> {
    return this._card?.getGridOptions?.() ?? { columns: 12 };
  }

  public getLayoutOptions(): Record<string, unknown> {
    return this._card?.getLayoutOptions?.() ?? {};
  }

  protected render() {
    return this._card ?? nothing;
  }

  static styles = css`
    :host {
      display: block;
      height: 100%;
    }
    :host > * {
      height: 100%;
    }
  `;
}

async function createCard(config: LovelaceCardConfig): Promise<InnerCard> {
  const w = window as unknown as { loadCardHelpers?: () => Promise<CardHelpers> };
  if (typeof w.loadCardHelpers === "function") {
    const helpers = await w.loadCardHelpers();
    return helpers.createCardElement(config);
  }
  // Outside Home Assistant (tests / dev page): plain custom element by tag.
  const tag = config.type.startsWith("custom:")
    ? config.type.slice("custom:".length)
    : `hui-${config.type}-card`;
  const el = document.createElement(tag) as InnerCard;
  el.setConfig?.(config);
  return el;
}

function errorCard(message: string, config: LovelaceCardConfig): InnerCard {
  const el = document.createElement("hui-error-card") as InnerCard;
  try {
    el.setConfig?.({ type: "error", error: message, origConfig: config });
  } catch {
    el.textContent = message;
  }
  return el;
}

if (!customElements.get(STYLE_CARD_TAG)) {
  customElements.define(STYLE_CARD_TAG, LiveStyleCard);
}

declare global {
  interface HTMLElementTagNameMap {
    "live-style-card": LiveStyleCard;
  }
}
