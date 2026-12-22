import { css, html, nothing, svg } from "lit";
import type { HomeAssistant } from "./ha-types";
import { AuroraElement, type TapConfig } from "./card/aurora-base";
import { TONE_COLORS, readValue, sparkPath, toNumber } from "./card/aurora-core";
import type { ValueConfig } from "./card/aurora-core";

/**
 * live-tiles-card: one card for a whole group of values, switches and settings.
 * Colour follows thresholds, old data is marked, settings unlock in place.
 */
export const TILES_CARD_TAG = "live-tiles-card";

interface TileItem extends ValueConfig {
  name: string;
  icon?: string;
  color?: string;
  kind?: "value" | "toggle" | "setting" | "action";
  /** Bar under the value. */
  bar?: { min?: number; max?: number; target?: string };
  spark?: boolean;
  /** Small second line. */
  sub?: ValueConfig & { prefix?: string };
  wide?: boolean;
  tap?: TapConfig;
}
interface TilesConfig {
  title?: string;
  icon?: string;
  navigate?: string;
  items: TileItem[];
  /** Helper that must be on before settings can be changed. */
  lock_entity?: string;
  /** compact = label left, value right, one row each. */
  layout?: "tiles" | "compact";
}
type StatRow = { mean?: number | null };

export class LiveTilesCard extends AuroraElement<TilesConfig> {
  static properties = { ...AuroraElement.properties, _sparks: { state: true } };

  private _sparks: Record<string, number[]> = {};
  private _timer?: ReturnType<typeof setInterval>;
  private _loaded = false;

  public setConfig(config: TilesConfig): void {
    if (!Array.isArray(config.items)) throw new Error("live-tiles-card: items needed");
    this._config = config;
    this._loaded = false;
  }

  public connectedCallback(): void {
    super.connectedCallback();
    this._timer = setInterval(() => void this._loadSparks(), 300_000);
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    clearInterval(this._timer);
  }

  protected watched(): string[] {
    const c = this._config;
    return [
      ...(c?.lock_entity ? [c.lock_entity] : []),
      ...(c?.items ?? []).flatMap((i) =>
        [i.entity, i.sub?.entity, i.bar?.target].filter((e): e is string => !!e),
      ),
    ];
  }

  protected updated(): void {
    if (this.hass && !this._loaded) {
      this._loaded = true;
      void this._loadSparks();
    }
  }

  /** One statistics call for all sparklines of the card, 24 h at 5 min. */
  private async _loadSparks(): Promise<void> {
    const ids = this._config?.items.filter((i) => i.spark).map((i) => i.entity) ?? [];
    if (!ids.length || !this.hass?.callWS) return;
    try {
      const res = await this.hass.callWS<Record<string, StatRow[]>>({
        type: "recorder/statistics_during_period",
        start_time: new Date(Date.now() - 86_400_000).toISOString(),
        statistic_ids: ids,
        period: "5minute",
        types: ["mean"],
      });
      const out: Record<string, number[]> = {};
      for (const id of ids) {
        out[id] = (res[id] ?? []).map((r) => r.mean).filter((v): v is number => v != null);
      }
      this._sparks = out;
    } catch (err) {
      console.warn("[live-tiles-card] sparkline load failed:", err);
    }
  }

  private _bar(
    i: TileItem,
    num: number | undefined,
    color: string,
    states: HomeAssistant["states"],
  ) {
    if (!i.bar || num === undefined) return nothing;
    const min = i.bar.min ?? 0;
    const max = i.bar.max ?? 100;
    const pct = (v: number) => Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100));
    const target = i.bar.target ? toNumber(states[i.bar.target]?.state) : undefined;
    return html`<span class="bar"
      ><span style="width:${pct(num)}%;background:${color}"></span>${target === undefined
        ? nothing
        : html`<em style="left:${pct(target)}%"></em>`}</span
    >`;
  }

  private _tile(i: TileItem) {
    const states = this.hass!.states;
    const c = this._config!;
    const st = states[i.entity];
    const r = readValue(states, i);
    const kind = i.kind ?? "value";
    const on = kind === "toggle" && st?.state === "on";
    const unlocked = !c.lock_entity || states[c.lock_entity]?.state === "on";
    const base = this.roleColor(i.color);
    const color = r.tone ? TONE_COLORS[r.tone] : base;
    const sub = i.sub ? readValue(states, i.sub) : undefined;
    const note =
      r.stale ??
      r.toneLabel ??
      (sub ? `${i.sub?.prefix ?? ""}${sub.text}${sub.unit ? ` ${sub.unit}` : ""}` : undefined);
    const spark = i.spark ? sparkPath(this._sparks[i.entity] ?? [], 100, 28) : "";
    const click = () => {
      if (kind === "toggle") {
        if (unlocked) {
          this.act({
            service: "homeassistant.toggle",
            data: { entity_id: i.entity },
            confirm: i.tap?.confirm,
          });
        }
      } else this.act(i.tap ?? { more_info: i.entity });
    };
    const attrs = st?.attributes ?? {};
    const slider = kind === "setting" && unlocked && r.num !== undefined;
    const cls = `tile glass ${on ? "on" : ""} ${i.wide || slider ? "wide" : ""} ${r.stale ? "stale" : ""}`;
    return html`<div class=${cls} style="--c:${color};--b:${base}">
      <button
        class="open"
        aria-label=${i.name}
        aria-pressed=${kind === "toggle" ? String(on) : nothing}
        @click=${click}
      ></button>
      <span class="label">
        ${i.icon ? html`<ha-icon .icon=${i.icon}></ha-icon>` : nothing}<span
          class=${kind === "action" ? "t strong" : "t"}
          >${i.name}</span
        >
      </span>
      ${kind === "action"
        ? nothing
        : kind === "toggle"
          ? html`<span class="sw ${on ? "on" : ""} ${unlocked ? "" : "locked"}"></span>`
          : html`<span class="val num ${r.tone ? "toned" : ""}"
              >${r.text}${r.unit ? html`<small>${r.unit}</small>` : nothing}</span
            >`}
      ${note
        ? html`<span class="note one ${r.stale || r.tone ? "flag" : ""}">${note}</span>`
        : nothing}
      ${this._bar(i, r.num, color, states)}
      ${slider
        ? html`<input
            type="range"
            aria-label=${i.name}
            min=${Number(attrs.min ?? 0)}
            max=${Number(attrs.max ?? 100)}
            step=${Number(attrs.step ?? 1)}
            .value=${String(r.num)}
            @change=${(ev: Event) =>
              this.act({
                service: `${i.entity.split(".")[0]}.set_value`,
                data: { entity_id: i.entity, value: Number((ev.target as HTMLInputElement).value) },
              })}
          />`
        : nothing}
      ${spark
        ? svg`<svg viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><path class="area" d="${spark}L100 28L0 28Z"/><path class="line" d=${spark} /></svg>`
        : nothing}
    </div>`;
  }

  protected render() {
    const c = this._config;
    if (!c || !this.hass) return nothing;
    const unlocked = c.lock_entity && this.hass.states[c.lock_entity]?.state === "on";
    return html`<div class="bar-head">
        ${this.heading(c.title, c.icon, c.navigate)}
        ${c.lock_entity
          ? html`<button
              class="lock ${unlocked ? "open-lock" : ""}"
              @click=${() =>
                this.act({
                  service: "input_boolean.toggle",
                  data: { entity_id: c.lock_entity },
                })}
            >
              <ha-icon .icon=${unlocked ? "mdi:lock-open-variant" : "mdi:lock"}></ha-icon>
              ${unlocked ? "Unlocked" : "Edit"}
            </button>`
          : nothing}
      </div>
      <div class=${c.layout === "compact" ? "grid compact glass" : "grid"}>
        ${c.items.map((i) => this._tile(i))}
      </div>`;
  }

  static styles = [
    AuroraElement.base,
    css`
      .bar-head {
        display: flex;
        justify-content: space-between;
        align-items: start;
      }
      .lock {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 14px;
        color: var(--soft);
        min-height: 44px;
        margin: -10px 4px 0;
        --mdc-icon-size: 17px;
      }
      .open-lock {
        color: #ff9f43;
      }
      .grid {
        display: grid;
        gap: 8px;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        grid-auto-flow: dense;
      }
      @container (min-width: 620px) {
        .grid:not(.compact) {
          grid-template-columns: repeat(4, minmax(0, 1fr));
        }
      }
      .tile {
        position: relative;
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-content: start;
        gap: 2px 8px;
        padding: 12px 14px;
        overflow: hidden;
      }
      .tile > * {
        grid-column: 1 / -1;
      }
      .wide,
      .grid:not(.compact) > .tile:last-child:nth-child(odd):not(.wide ~ *) {
        grid-column: 1 / -1;
      }
      @container (min-width: 620px) {
        .grid:not(.compact) > .tile:last-child:nth-child(odd):not(.wide) {
          grid-column: auto;
        }
      }
      .open {
        position: absolute;
        inset: 0;
        border-radius: inherit;
      }
      .label {
        display: flex;
        align-items: center;
        gap: 7px;
        font-size: 14px;
        line-height: 20px;
        color: var(--soft);
        --mdc-icon-size: 18px;
      }
      .label ha-icon {
        color: var(--b);
        flex: none;
      }
      .strong {
        color: var(--primary-text-color, #f2f4fb);
        font-weight: 600;
      }
      .val {
        font-size: 21px;
        font-weight: 650;
        line-height: 1.25;
        overflow-wrap: anywhere;
      }
      .val.toned,
      .flag {
        color: var(--c);
      }
      .stale .val {
        opacity: 0.6;
      }
      small {
        font-size: 13px;
        font-weight: 500;
        color: var(--soft);
        margin-inline-start: 3px;
      }
      .note {
        font-size: 13px;
        color: var(--soft);
      }
      .note.flag {
        color: var(--c);
      }
      .stale .note.flag {
        color: #ff9f43;
      }
      .bar {
        position: relative;
        height: 8px;
        border-radius: 4px;
        background: rgba(255, 255, 255, 0.12);
        margin-top: 6px;
      }
      .bar span {
        position: absolute;
        inset: 0 auto 0 0;
        border-radius: 4px;
      }
      .bar em {
        position: absolute;
        top: -3px;
        width: 3px;
        height: 14px;
        margin-inline-start: -1px;
        border-radius: 2px;
        background: #fff;
      }
      .tile > svg {
        width: 100%;
        height: 30px;
        margin-top: 6px;
        pointer-events: none;
      }
      .line {
        fill: none;
        stroke: var(--b);
        stroke-width: 2;
        vector-effect: non-scaling-stroke;
      }
      .area {
        fill: var(--b);
        opacity: 0.14;
      }
      /* switches: label left, switch right */
      .tile:has(.sw) {
        align-items: center;
        min-height: 56px;
        align-content: center;
      }
      .tile:has(.sw) .label {
        grid-column: 1;
        color: inherit;
      }
      .tile.on {
        background: color-mix(in srgb, var(--b) 18%, transparent);
        border-color: color-mix(in srgb, var(--b) 45%, transparent);
      }
      .sw {
        grid-column: 2 !important;
        width: 38px;
        height: 22px;
        border-radius: 11px;
        background: rgba(255, 255, 255, 0.18);
        position: relative;
        pointer-events: none;
      }
      .sw::after {
        content: "";
        position: absolute;
        inset: 3px auto 3px 3px;
        width: 16px;
        border-radius: 50%;
        background: #dfe4f7;
      }
      .sw.on {
        background: var(--b);
      }
      .sw.on::after {
        left: 19px;
        background: #fff;
      }
      .sw.locked {
        opacity: 0.55;
      }
      input[type="range"] {
        position: relative;
        width: 100%;
        height: 44px;
        margin: 0;
        accent-color: var(--b);
      }
      /* compact: a list, label left, value right */
      .compact {
        gap: 0;
        padding: 4px 0;
        grid-template-columns: minmax(0, 1fr);
      }
      @container (min-width: 620px) {
        .compact {
          grid-template-columns: repeat(2, minmax(0, 1fr));
          column-gap: 12px;
        }
      }
      .compact .tile {
        background: none;
        border: 0;
        border-radius: 0;
        min-height: 44px;
        align-items: center;
        align-content: center;
        padding: 6px 16px;
        grid-column: auto;
      }
      .compact .label {
        grid-column: 1;
        font-size: 15px;
      }
      .compact .val {
        grid-column: 2;
        grid-row: 1;
        font-size: 16px;
        text-align: end;
      }
      .compact .note {
        text-align: end;
        grid-column: 1 / -1;
      }
    `,
  ];
}
if (!customElements.get(TILES_CARD_TAG)) customElements.define(TILES_CARD_TAG, LiveTilesCard);
