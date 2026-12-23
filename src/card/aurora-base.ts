import { LitElement, css, html, nothing } from "lit";
import type { HomeAssistant } from "../ha-types";
import { ROLE_COLORS, readValue, type Reading, type ValueConfig } from "./aurora-core";
import { composeTemplate, parseTemplateResult } from "./style-templates";

export interface TapConfig {
  navigate?: string;
  more_info?: string;
  service?: string;
  data?: Record<string, unknown>;
  /** Ask for a second tap. */
  confirm?: string | boolean;
}

/** Base class: config, entity-filtered updates, actions and the shared glass look. */
export abstract class AuroraElement<C> extends LitElement {
  static properties = {
    hass: { attribute: false },
    _config: { state: true },
    _rendered: { state: true },
    _armed: { state: true },
  };

  public hass?: HomeAssistant;
  protected _config?: C;

  private _rendered: Record<string, string> = {};
  private _sub?: Promise<() => Promise<void>>;
  private _subTemplate?: string;
  /** Tap waiting for its second, confirming tap. */
  protected _armed?: TapConfig;
  private _armTimer?: ReturnType<typeof setTimeout>;
  private _holdTimer?: ReturnType<typeof setTimeout>;
  private _held = false;
  private _clock?: ReturnType<typeof setInterval>;

  protected abstract watched(): string[];
  /** Every value the card shows; used to find templates. */
  protected abstract values(): (ValueConfig | undefined)[];

  protected read(cfg: ValueConfig): Reading {
    return readValue(
      this.hass?.states,
      cfg,
      Date.now(),
      cfg.template ? this._rendered[cfg.template] : undefined,
    );
  }

  public connectedCallback(): void {
    super.connectedCallback();
    this.syncTemplates();
    this.requestUpdate();
    // Age marks, relative times and the greeting change with the clock, not with a state.
    this._clock = setInterval(() => {
      if (!document.hidden) this.requestUpdate();
    }, 60_000);
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._dropTemplates();
    clearInterval(this._clock);
    clearTimeout(this._armTimer);
    clearTimeout(this._holdTimer);
    this._armed = undefined;
  }

  protected updated(): void {
    this.syncTemplates();
  }

  /** One render_template subscription per card, open only while it is on screen. */
  protected syncTemplates(): void {
    const list = [...new Set(this.values().flatMap((v) => (v?.template ? [v.template] : [])))];
    const want =
      this.isConnected && this.hass?.connection
        ? composeTemplate(Object.fromEntries(list.map((t, i) => [`t${i}`, t])))
        : undefined;
    if (want === this._subTemplate) return;
    this._dropTemplates();
    if (!want) return;
    this._subTemplate = want;
    this._sub = this.hass!.connection!.subscribeMessage<{ result?: unknown; error?: string }>(
      (msg) => {
        if (this._subTemplate !== want) return;
        if (msg.error !== undefined) console.warn("[aurora card] template error:", msg.error);
        else {
          const res = parseTemplateResult(msg.result);
          this._rendered = Object.fromEntries(list.map((t, i) => [t, res[`t${i}`] ?? ""]));
        }
      },
      { type: "render_template", template: want, strict: false, report_errors: true },
    ).catch((err: unknown) => {
      console.warn("[aurora card] template subscription failed:", err);
      return async () => {};
    });
  }

  private _dropTemplates(): void {
    const sub = this._sub;
    this._sub = undefined;
    this._subTemplate = undefined;
    void sub?.then((off) => off().catch(() => undefined));
  }

  /** Press and hold opens the entity dialog. */
  protected holdStart(entity?: string): void {
    this._held = false;
    clearTimeout(this._holdTimer);
    if (!entity) return;
    this._holdTimer = setTimeout(() => {
      this._held = true;
      this.act({ more_info: entity });
    }, 550);
  }

  protected holdEnd(): void {
    clearTimeout(this._holdTimer);
  }

  /** True once after a hold, so that the click that follows does nothing. */
  protected wasHeld(): boolean {
    const held = this._held;
    this._held = false;
    return held;
  }

  protected shouldUpdate(changed: Map<string, unknown>): boolean {
    // Nothing listed = requestUpdate() from the clock or from connecting.
    if (changed.size !== 1 || !changed.has("hass")) return true;
    const old = changed.get("hass") as HomeAssistant | undefined;
    if (!old) return true;
    return this.watched().some((id) => old.states[id] !== this.hass?.states[id]);
  }

  protected roleColor(color?: string): string {
    return (color && ROLE_COLORS[color]) || color || ROLE_COLORS.neutral;
  }

  protected heading(title?: string, icon?: string, navigate?: string) {
    if (!title) return nothing;
    const body = html`${icon ? html`<ha-icon .icon=${icon}></ha-icon>` : nothing}<span
        >${title}</span
      >`;
    return navigate
      ? html`<button class="head link" @click=${() => this.act({ navigate })}>
          ${body}<ha-icon .icon=${"mdi:chevron-right"}></ha-icon>
        </button>`
      : html`<div class="head">${body}</div>`;
  }

  protected act(tap?: TapConfig, ev?: Event): void {
    ev?.stopPropagation();
    if (!tap) return;
    if (tap.navigate) {
      history.pushState(null, "", tap.navigate);
      window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
    } else if (tap.service) {
      if (tap.confirm && this._armed?.service !== tap.service + JSON.stringify(tap.data)) {
        // No browser dialogs: the tile asks for a second tap instead.
        this._armed = { service: tap.service + JSON.stringify(tap.data) };
        clearTimeout(this._armTimer);
        this._armTimer = setTimeout(() => (this._armed = undefined), 4000);
        return;
      }
      this._armed = undefined;
      const [domain, service] = tap.service.split(".", 2);
      void this.hass?.callService?.(domain, service, tap.data);
    } else if (tap.more_info) {
      this.dispatchEvent(
        new CustomEvent("hass-more-info", {
          bubbles: true,
          composed: true,
          detail: { entityId: tap.more_info },
        }),
      );
    }
  }

  protected isArmed(tap?: TapConfig): boolean {
    return !!tap?.service && this._armed?.service === tap.service + JSON.stringify(tap.data);
  }

  public getCardSize(): number {
    return 4;
  }

  public getGridOptions(): Record<string, unknown> {
    return { columns: "full", rows: "auto" };
  }

  static base = css`
    :host {
      display: block;
      container-type: inline-size;
      color: var(--primary-text-color, #f2f4fb);
      --soft: var(--secondary-text-color, rgba(226, 232, 255, 0.78));
    }
    * {
      box-sizing: border-box;
      min-width: 0;
    }
    ha-icon {
      display: inline-flex;
      flex: none;
    }
    button {
      font: inherit;
      color: inherit;
      text-align: start;
      background: none;
      border: 0;
      padding: 0;
      margin: 0;
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
      -webkit-touch-callout: none;
      user-select: none;
      -webkit-user-select: none;
      touch-action: manipulation;
    }
    button:focus-visible {
      outline: 2px solid #fff;
      outline-offset: 2px;
    }
    .head {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 16px;
      font-weight: 600;
      line-height: 24px;
      margin: 0 4px 10px;
      --mdc-icon-size: 20px;
    }
    .head.link ha-icon:last-child {
      opacity: 0.6;
    }
    .glass {
      background: var(--ha-card-background, rgba(255, 255, 255, 0.07));
      border: 1px solid var(--ha-card-border-color, rgba(255, 255, 255, 0.12));
      border-radius: var(--aurora-radius, 18px);
    }
    .one {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .num {
      font-variant-numeric: tabular-nums;
    }
  `;
}
