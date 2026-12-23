import { css, html, nothing } from "lit";
import { AuroraElement } from "./card/aurora-base";
import { TONE_COLORS } from "./card/aurora-core";
import type { ValueConfig } from "./card/aurora-core";

/**
 * live-rooms-card: every room as one equal tile. Temperature first, humidity
 * second, lights as their own button. Tap the room = pop-up, tap lit lights = off.
 */
export const ROOMS_CARD_TAG = "live-rooms-card";

interface Room {
  name: string;
  icon: string;
  temperature?: string;
  humidity?: string;
  /** Small text beside the temperature when it is not the room air, e.g. "tank". */
  temperature_note?: string;
  lights?: string[];
  /** Comfort range; false = not judged (attic, garden). */
  comfort?: [number, number] | false;
  humidity_max?: number;
  /** One extra status line instead of the light button. */
  status?: ValueConfig & { icon?: string; prefix?: string };
  navigate?: string;
}
interface RoomsConfig {
  title?: string;
  icon?: string;
  navigate?: string;
  rooms: Room[];
  comfort?: [number, number];
  humidity_max?: number;
}

export class LiveRoomsCard extends AuroraElement<RoomsConfig> {
  public static getStubConfig(): Record<string, unknown> {
    return { title: "Rooms", rooms: [{ name: "Living room", icon: "mdi:sofa" }] };
  }

  public setConfig(config: RoomsConfig): void {
    if (!Array.isArray(config.rooms)) throw new Error("live-rooms-card: rooms needed");
    this._config = config;
  }

  protected watched(): string[] {
    return (this._config?.rooms ?? []).flatMap((r) =>
      [r.temperature, r.humidity, r.status?.entity, ...(r.lights ?? [])].filter(
        (e): e is string => !!e,
      ),
    );
  }

  protected values() {
    return (this._config?.rooms ?? []).map((r) => r.status);
  }

  private _room(room: Room) {
    const states = this.hass!.states;
    const c = this._config!;
    const range = room.comfort === false ? undefined : (room.comfort ?? c.comfort ?? [18, 24]);
    const t = room.temperature
      ? this.read({
          entity: room.temperature,
          precision: 1,
          thresholds: range && [
            { below: range[0], tone: "info", label: "Cold" },
            { above: range[1], tone: "warn", label: "Warm" },
          ],
        })
      : undefined;
    const h = room.humidity
      ? this.read({
          entity: room.humidity,
          precision: 0,
          thresholds:
            room.comfort === false
              ? undefined
              : [
                  {
                    above: room.humidity_max ?? c.humidity_max ?? 65,
                    tone: "warn",
                    label: "Humid",
                  },
                ],
        })
      : undefined;
    const lit = (room.lights ?? []).filter((l) => states[l]?.state === "on");
    const st = room.status ? this.read(room.status) : undefined;
    const open = () => this.act({ navigate: room.navigate });
    return html`<div class="room glass ${lit.length ? "lit" : ""}">
      <button
        class="open"
        aria-label="Open ${room.name}"
        @pointerdown=${() => this.holdStart(room.temperature)}
        @pointerup=${() => this.holdEnd()}
        @pointercancel=${() => this.holdEnd()}
        @pointerleave=${() => this.holdEnd()}
        @click=${() => this.wasHeld() || open()}
      ></button>
      <span class="name"
        ><ha-icon .icon=${room.icon}></ha-icon><span class="one">${room.name}</span></span
      >
      <span class="vals num">
        ${t
          ? html`<b style=${t.tone ? `color:${TONE_COLORS[t.tone]}` : ""}>${t.text}°</b>`
          : nothing}
        ${room.temperature_note ? html`<i>${room.temperature_note}</i>` : nothing}
        ${h
          ? html`<i style=${h.tone ? `color:${TONE_COLORS[h.tone]}` : ""}
              >${h.text}%${h.toneLabel ? ` ${h.toneLabel.toLowerCase()}` : ""}</i
            >`
          : nothing}
      </span>
      ${room.lights
        ? lit.length
          ? html`<button
              class="chip on"
              @click=${(ev: Event) =>
                this.act({ service: "light.turn_off", data: { entity_id: lit } }, ev)}
            >
              <ha-icon .icon=${"mdi:lightbulb"}></ha-icon>${lit.length} on
            </button>`
          : html`<span class="chip"><ha-icon .icon=${"mdi:lightbulb-outline"}></ha-icon>Off</span>`
        : st
          ? html`<span class="chip" style=${st.tone ? `color:${TONE_COLORS[st.tone]}` : ""}>
              ${room.status?.icon ? html`<ha-icon .icon=${room.status.icon}></ha-icon>` : nothing}
              <span class="one"
                >${room.status?.prefix ?? ""}${st.text}${st.unit}${st.stale
                  ? ` · ${st.stale}`
                  : ""}</span
              >
            </span>`
          : nothing}
    </div>`;
  }

  protected render() {
    const c = this._config;
    if (!c || !this.hass) return nothing;
    return html`${this.heading(c.title, c.icon, c.navigate)}
      <div class="grid">${c.rooms.map((r) => this._room(r))}</div>`;
  }

  static styles = [
    AuroraElement.base,
    css`
      .grid {
        display: grid;
        gap: 8px;
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      @container (min-width: 560px) {
        .grid {
          grid-template-columns: repeat(3, minmax(0, 1fr));
        }
      }
      @container (min-width: 860px) {
        .grid {
          grid-template-columns: repeat(4, minmax(0, 1fr));
        }
      }
      @container (min-width: 1200px) {
        .grid {
          grid-template-columns: repeat(6, minmax(0, 1fr));
        }
      }
      .room {
        position: relative;
        display: grid;
        gap: 4px;
        padding: 12px 14px 10px;
      }
      .lit {
        background: rgba(255, 201, 77, 0.15);
        border-color: rgba(255, 201, 77, 0.45);
      }
      .open {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        border-radius: inherit;
      }
      .name {
        display: flex;
        align-items: center;
        gap: 7px;
        font-size: 15px;
        font-weight: 600;
        --mdc-icon-size: 19px;
      }
      .name ha-icon {
        color: var(--soft);
        flex: none;
      }
      .lit .name ha-icon {
        color: #ffc94d;
      }
      .vals {
        display: flex;
        align-items: baseline;
        flex-wrap: wrap;
        gap: 0 9px;
      }
      .vals b {
        font-size: 25px;
        font-weight: 650;
        line-height: 1.2;
      }
      .vals i {
        font-style: normal;
        font-size: 14px;
        color: var(--soft);
      }
      .chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        justify-self: start;
        max-width: 100%;
        min-height: 32px;
        font-size: 14px;
        color: var(--soft);
        --mdc-icon-size: 17px;
      }
      .chip ha-icon {
        flex: none;
      }
      .chip.on {
        position: relative;
        padding: 0 12px 0 8px;
        margin-inline-start: -4px;
        border-radius: 12px;
        background: #ffc94d;
        color: #2a1f00;
        font-weight: 650;
      }
      .chip.on::after {
        content: "";
        position: absolute;
        inset: -6px;
      }
    `,
  ];
}
if (!customElements.get(ROOMS_CARD_TAG)) customElements.define(ROOMS_CARD_TAG, LiveRoomsCard);
