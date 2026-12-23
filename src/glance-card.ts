import { css, html, nothing } from "lit";
import { AuroraElement, type TapConfig } from "./card/aurora-base";
import { TONE_COLORS, matchThreshold, toNumber } from "./card/aurora-core";
import type { Threshold, Tone, ValueConfig } from "./card/aurora-core";

/**
 * live-glance-card: page title, the few numbers that matter, and one place for
 * everything that needs attention (collapses to a single line when all is well).
 */
export const GLANCE_CARD_TAG = "live-glance-card";

interface GlanceItem extends ValueConfig {
  name: string;
  icon: string;
  color?: string;
  sub?: ValueConfig & { prefix?: string };
  tap?: TapConfig;
}
interface AlertItem extends Threshold {
  entity?: string;
  /** Same check on many sensors, one alert each (name defaults to the friendly name). */
  entities?: string[];
  name?: string;
  icon: string;
  /** Text after the name; {} is the state, {attr} an attribute. */
  text?: string;
  tap?: TapConfig;
}
interface GlanceConfig {
  title?: string;
  greeting?: boolean;
  items?: GlanceItem[];
  alerts?: AlertItem[];
  ok_text?: string;
}
const RANK: Record<Tone, number> = { alert: 0, warn: 1, info: 2, ok: 3, off: 4 };

export class LiveGlanceCard extends AuroraElement<GlanceConfig> {
  public static getStubConfig(): Record<string, unknown> {
    return {
      greeting: true,
      items: [{ name: "Sun", entity: "sun.sun", icon: "mdi:white-balance-sunny", color: "solar" }],
    };
  }

  public setConfig(config: GlanceConfig): void {
    if (!config.items && !config.alerts)
      throw new Error("live-glance-card: items or alerts needed");
    this._config = config;
  }

  protected watched(): string[] {
    const c = this._config;
    return [
      ...(c?.items ?? []).flatMap((i) => [i.entity, i.sub?.entity].filter((e): e is string => !!e)),
      ...this._alerts().map((a) => a.entity),
    ];
  }

  protected values() {
    return (this._config?.items ?? []).flatMap((i) => [i, i.sub]);
  }

  private _alerts(): (AlertItem & { entity: string })[] {
    return (this._config?.alerts ?? []).flatMap((a) =>
      (a.entities ?? (a.entity ? [a.entity] : [])).map((entity) => ({ ...a, entity })),
    );
  }

  private _title(): string | undefined {
    if (!this._config?.greeting) return this._config?.title;
    const h = new Date().getHours();
    return `Good ${h < 12 ? "morning" : h < 18 ? "afternoon" : "evening"}`;
  }

  /** {} = state, {name} = attribute (lists are joined). */
  private _text(a: AlertItem): string {
    const st = this.hass?.states[a.entity ?? ""];
    return (a.text ?? "").replace(/\{(\w*)\}/g, (_m, key: string) => {
      const v = key ? st?.attributes[key] : st?.state;
      return Array.isArray(v) ? v.join(", ") : String(v ?? "");
    });
  }

  protected render() {
    const c = this._config;
    if (!c || !this.hass) return nothing;
    const states = this.hass.states;
    const all = this._alerts();
    // "All fine" is only true when every critical sensor can be read.
    const offline = all.filter(
      (a) =>
        a.tone === "alert" &&
        ["unavailable", "unknown", undefined].includes(states[a.entity]?.state),
    );
    const active = all
      .filter((a) => {
        const s = states[a.entity]?.state;
        return s !== undefined && !!matchThreshold(s, toNumber(s), [a]);
      })
      .sort((a, b) => RANK[a.tone] - RANK[b.tone]);
    return html`<div class="top">
        <h1>${this._title()}</h1>
        ${c.alerts && offline.length
          ? html`<button
              class="allok offline"
              @click=${() => this.act({ more_info: offline[0].entity })}
            >
              <ha-icon .icon=${"mdi:lan-disconnect"}></ha-icon>${offline.length} status
              ${offline.length === 1 ? "sensor" : "sensors"} offline
            </button>`
          : c.alerts && !active.length
            ? html`<span class="allok"
                ><ha-icon .icon=${"mdi:check-circle"}></ha-icon>${c.ok_text ?? "All good"}</span
              >`
            : nothing}
      </div>
      ${active.length
        ? html`<div class="alerts">
            ${active.map(
              (a) =>
                html`<button
                  class="alert"
                  style="--c:${TONE_COLORS[a.tone]}"
                  @click=${() => this.act(a.tap ?? { more_info: a.entity })}
                >
                  <ha-icon .icon=${a.icon}></ha-icon>
                  <span
                    ><b>${a.name ?? states[a.entity]?.attributes.friendly_name ?? a.entity}</b>
                    ${this._text(a)}</span
                  >
                </button>`,
            )}
          </div>`
        : nothing}
      <div class="items" style="--n:${c.items?.length ?? 1}">
        ${(c.items ?? []).map((i) => {
          const r = this.read(i);
          const s = i.sub ? this.read(i.sub) : undefined;
          const tone = r.tone ? TONE_COLORS[r.tone] : undefined;
          return html`<button
            class="item glass"
            style="--c:${this.roleColor(i.color)}"
            @click=${() => this.act(i.tap ?? (i.entity ? { more_info: i.entity } : undefined))}
          >
            <span class="label"
              ><ha-icon .icon=${i.icon}></ha-icon><span class="one">${i.name}</span></span
            >
            <span
              class="val num ${r.num === undefined && r.text.length > 9 ? "long" : "one"}"
              style=${tone ? `color:${tone}` : ""}
              >${r.text}${r.unit ? html`<small>${r.unit}</small>` : nothing}</span
            >
            <span class="sub one"
              >${r.stale ??
              r.toneLabel ??
              (s ? `${i.sub?.prefix ?? ""}${s.text}${s.unit ? ` ${s.unit}` : ""}` : "\u00a0")}</span
            >
          </button>`;
        })}
      </div>`;
  }

  static styles = [
    AuroraElement.base,
    css`
      .top {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 4px 16px;
        margin: 0 4px 12px;
      }
      h1 {
        font-size: clamp(26px, 5cqi, 34px);
        line-height: 1.15;
        font-weight: 700;
        margin: 0;
      }
      .allok {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 15px;
        color: #5ad48a;
        --mdc-icon-size: 18px;
      }
      .offline {
        color: #ff9f43;
      }
      .alerts {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 12px;
      }
      .alert {
        display: flex;
        align-items: center;
        gap: 10px;
        min-height: 44px;
        padding: 8px 16px 8px 12px;
        border-radius: 14px;
        font-size: 15px;
        background: color-mix(in srgb, var(--c) 22%, transparent);
        border: 1px solid color-mix(in srgb, var(--c) 55%, transparent);
      }
      .alert ha-icon {
        color: var(--c);
      }
      .items {
        display: grid;
        gap: 8px;
        grid-template-columns: repeat(3, minmax(0, 1fr));
      }
      .item {
        padding: 12px 14px;
        display: grid;
        gap: 2px;
        align-content: start;
      }
      .label {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 14px;
        color: var(--soft);
        --mdc-icon-size: 18px;
      }
      .label ha-icon {
        color: var(--c);
        flex: none;
      }
      .val {
        font-size: clamp(21px, 6cqi, 30px);
        font-weight: 650;
        line-height: 1.2;
      }
      small {
        font-size: 0.55em;
        font-weight: 500;
        margin-inline-start: 3px;
        color: var(--soft);
      }
      .long {
        font-size: 17px;
        overflow-wrap: anywhere;
      }
      @container (max-width: 390px) {
        .item {
          padding: 10px;
        }
        .label {
          gap: 4px;
          font-size: 13px;
          --mdc-icon-size: 16px;
        }
      }
      .sub {
        font-size: 13px;
        color: var(--soft);
      }
      @container (min-width: 760px) {
        .items {
          grid-template-columns: repeat(var(--n), minmax(0, 1fr));
        }
        .item {
          padding: 14px 18px;
        }
        .val {
          font-size: 28px;
        }
      }
    `,
  ];
}
if (!customElements.get(GLANCE_CARD_TAG)) customElements.define(GLANCE_CARD_TAG, LiveGlanceCard);
