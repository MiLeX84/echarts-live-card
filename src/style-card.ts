import { LitElement, css, html, nothing } from "lit";
import { styleMap } from "lit/directives/style-map.js";
import type { HomeAssistant, LovelaceCardConfig } from "./ha-types";
import {
  applyCardVariables,
  cardStyleVariables,
  validateStyleCardConfig,
  type LiveStyleCardConfig,
} from "./card/style-vars";
import {
  collectTemplates,
  composeTemplate,
  parseTemplateResult,
  renderedVariables,
  resolveBar,
  type BarState,
} from "./card/style-templates";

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
 *
 * Variable values and bar fields may be Jinja templates; all of a card's
 * templates are rendered by HA in one render_template subscription, which is
 * open only while the card is connected (on screen).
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
    _bar: { state: true },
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
  private _bar?: BarState;
  private _template?: string;
  private _rendered: Record<string, string> = {};
  private _unsub?: Promise<() => Promise<void>>;
  private _subTemplate?: string;
  private _warned = false;
  /** Template HA refused, and when it may be tried again. */
  private _refused?: { template: string; until: number };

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
    const template = composeTemplate(collectTemplates(cfg), cfg.template_setup);
    if (template !== this._template) {
      this._template = template;
      this._rendered = {};
    }
    this._applyStyle();
    this._syncSubscription();
    if (innerChanged || !this._card) void this._build();
  }

  public connectedCallback(): void {
    super.connectedCallback();
    this._syncSubscription();
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._unsubscribe();
  }

  /** Static variables + rendered template variables, and the bar. */
  private _applyStyle(): void {
    const cfg = this._config;
    if (!cfg) return;
    const vars = { ...cardStyleVariables(cfg), ...renderedVariables(this._rendered) };
    this._appliedVars = applyCardVariables(this, vars, this._appliedVars);
    const bar = resolveBar(cfg.bar, this._rendered);
    if (JSON.stringify(bar) !== JSON.stringify(this._bar)) this._bar = bar;
  }

  /** One render_template subscription per card, only while connected and templated. */
  private _syncSubscription(): void {
    const want = this.isConnected && this.hass?.connection ? this._template : undefined;
    if (want === this._subTemplate) return;
    // Without this, a broken template was sent to HA again on every state change.
    if (want && this._refused?.template === want && Date.now() < this._refused.until) return;
    this._unsubscribe();
    if (!want || !this.hass?.connection) return;
    this._subTemplate = want;
    this._unsub = this.hass.connection
      .subscribeMessage<{ result?: unknown; error?: string }>(
        (msg) => {
          if (this._subTemplate !== want) return;
          if (msg.error !== undefined) {
            if (!this._warned) console.warn("[live-style-card] template error:", msg.error);
            this._warned = true;
            return;
          }
          this._rendered = parseTemplateResult(msg.result);
          this._applyStyle();
        },
        { type: "render_template", template: want, strict: false, report_errors: true },
      )
      .catch((err: unknown) => {
        console.warn("[live-style-card] template subscription failed:", err);
        if (this._subTemplate === want) this._subTemplate = undefined;
        this._refused = { template: want, until: Date.now() + 60_000 };
        return async () => {};
      });
  }

  private _unsubscribe(): void {
    const unsub = this._unsub;
    this._unsub = undefined;
    this._subTemplate = undefined;
    if (unsub) {
      void unsub.then((fn) => fn().catch(() => undefined)).catch(() => undefined);
    }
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
    if (changed.has("hass") && this.hass && !this._subTemplate) this._syncSubscription();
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
    const bar = this._bar;
    if (!bar) return this._card ?? nothing;
    return html`${this._card ?? nothing}
      <div
        class="bar"
        style=${styleMap({
          left: `${bar.inset}px`,
          right: `${bar.inset}px`,
          bottom: `${bar.bottom}px`,
          height: `${bar.height}px`,
          borderRadius: `${bar.radius}px`,
          background: bar.track,
        })}
      >
        <div
          class="fill"
          style=${styleMap({
            width: `${bar.percent}%`,
            borderRadius: `${bar.radius}px`,
            background: bar.color,
            opacity: String(bar.opacity),
          })}
        ></div>
      </div>`;
  }

  static styles = css`
    :host {
      display: block;
      position: relative;
      height: 100%;
    }
    :host > * {
      height: 100%;
    }
    :host > .bar {
      position: absolute;
      overflow: hidden;
      pointer-events: none;
    }
    .fill {
      height: 100%;
      transition: width 0.6s ease;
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
