import { LitElement, css, html, nothing } from "lit";
import type { HomeAssistant } from "../ha-types";
import { ROLE_COLORS } from "./aurora-core";

export interface TapConfig {
  navigate?: string;
  more_info?: string;
  service?: string;
  data?: Record<string, unknown>;
  confirm?: string;
}

/** Base class: config, entity-filtered updates, actions and the shared glass look. */
export abstract class AuroraElement<C> extends LitElement {
  static properties = { hass: { attribute: false }, _config: { state: true } };

  public hass?: HomeAssistant;
  protected _config?: C;

  protected abstract watched(): string[];

  protected shouldUpdate(changed: Map<string, unknown>): boolean {
    if (changed.size > 1 || !changed.has("hass")) return true;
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
      if (tap.navigate.startsWith("#")) location.hash = tap.navigate;
      else {
        history.pushState(null, "", tap.navigate);
        window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
      }
    } else if (tap.service) {
      if (tap.confirm && !window.confirm(tap.confirm)) return;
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
