import { LitElement, css, html } from "lit";
import type { HomeAssistant } from "./ha-types";
import { flowColumns, flowLayout } from "./card/aurora-core";

/**
 * live-flow-view: a dashboard view for the same `sections:` config as the native
 * sections view, packed into the shortest column so a short section never leaves
 * a hole. Sections are positioned, never moved in the DOM: maps and charts keep
 * their state on resize. Edit mode hands over to the native sections view.
 *
 *   type: custom:live-flow-view
 *   max_columns: 4
 *   (section) min_grid_span: 2   -> 24 grid columns even on a phone, so two
 *                                   `columns: 12` cards fit side by side
 *   column_min_width: 340
 */
export const FLOW_VIEW_TAG = "live-flow-view";

type SectionEl = HTMLElement & {
  config?: { column_span?: number; min_grid_span?: number };
  hidden: boolean;
};
interface FlowViewConfig {
  max_columns?: number;
  column_min_width?: number;
  gap?: number;
  [key: string]: unknown;
}
interface LovelaceLike {
  editMode?: boolean;
}
type NativeView = HTMLElement & Record<string, unknown> & { setConfig(c: unknown): void };

export class LiveFlowView extends LitElement {
  static properties = {
    hass: { attribute: false },
    lovelace: { attribute: false },
    narrow: { type: Boolean },
    index: { type: Number },
    path: { attribute: false },
    cards: { attribute: false },
    badges: { attribute: false },
    sections: { attribute: false },
    isStrategy: { attribute: false },
  };

  public hass?: HomeAssistant;
  public lovelace?: LovelaceLike;
  public narrow = false;
  public index?: number;
  public path?: unknown;
  public cards: HTMLElement[] = [];
  public badges: HTMLElement[] = [];
  public sections: SectionEl[] = [];
  public isStrategy = false;

  private _config: FlowViewConfig = {};
  private _native?: NativeView;
  private _raf = 0;
  private _ro = new ResizeObserver(() => this._schedule());

  public setConfig(config: FlowViewConfig): void {
    this._config = config;
    this._native?.setConfig({ ...config, type: "sections" });
    this.requestUpdate();
  }

  public disconnectedCallback(): void {
    super.disconnectedCallback();
    this._ro.disconnect();
    cancelAnimationFrame(this._raf);
  }

  public connectedCallback(): void {
    super.connectedCallback();
    if (this.hasUpdated) this._observe();
  }

  private _useNative(): boolean {
    return !!this.lovelace?.editMode && !!customElements.get("hui-sections-view");
  }

  protected updated(changed: Map<string, unknown>): void {
    if (this._native) {
      for (const k of changed.keys()) this._native[k] = (this as Record<string, unknown>)[k];
    }
    if (changed.has("sections") || changed.has("lovelace")) this._observe();
    this._schedule();
  }

  private _observe(): void {
    this._ro.disconnect();
    if (this._useNative()) return;
    this._ro.observe(this);
    this.renderRoot.querySelectorAll(".item").forEach((el) => this._ro.observe(el));
  }

  private _schedule(): void {
    cancelAnimationFrame(this._raf);
    this._raf = requestAnimationFrame(() => this._place());
  }

  private _place(): void {
    const flow = this.renderRoot.querySelector<HTMLElement>(".flow");
    if (!flow) return;
    const width = flow.clientWidth;
    if (!width) return;
    const gap = this._config.gap ?? (width < 700 ? 20 : 28);
    const columns = flowColumns(
      width,
      this._config.column_min_width ?? 340,
      gap,
      this._config.max_columns ?? 4,
    );
    const els = [...flow.querySelectorAll<HTMLElement>(".item")];
    const spans = this.sections.map((s) => Math.min(s.config?.column_span ?? 1, columns));
    const colW = (width - gap * (columns - 1)) / columns;
    // Widths first: heights depend on them.
    els.forEach((el, i) => {
      el.style.width = `${colW * spans[i] + gap * (spans[i] - 1)}px`;
      // HA's grid section sizes its columns from this (12 per section column).
      el.style.setProperty(
        "--column-span",
        String(Math.max(spans[i], this.sections[i]?.config?.min_grid_span ?? 1)),
      );
    });
    const items = els.map((el, i) => ({
      height: this.sections[i]?.hidden ? 0 : el.offsetHeight,
      span: spans[i],
    }));
    const { boxes, height } = flowLayout(items, width, columns, gap);
    els.forEach((el, i) => {
      el.style.left = `${boxes[i].x}px`;
      el.style.top = `${boxes[i].y}px`;
    });
    flow.style.height = `${height}px`;
  }

  private _nativeView(): NativeView {
    if (!this._native) {
      const el = document.createElement("hui-sections-view") as unknown as NativeView;
      el.setConfig({ ...this._config, type: "sections" });
      for (const k of Object.keys(LiveFlowView.properties)) {
        el[k] = (this as Record<string, unknown>)[k];
      }
      this._native = el;
    }
    return this._native;
  }

  protected render() {
    if (this._useNative()) return this._nativeView();
    this._native = undefined;
    return html`<div class="flow">
      ${this.sections.map((s) => html`<div class="item">${s}</div>`)}
    </div>`;
  }

  static styles = css`
    :host {
      display: block;
      padding: 16px clamp(10px, 2.4vw, 40px) calc(24px + env(safe-area-inset-bottom));
    }
    .flow {
      position: relative;
      max-width: 1840px;
      margin: 0 auto;
    }
    .item {
      position: absolute;
    }
  `;
}
if (!customElements.get(FLOW_VIEW_TAG)) customElements.define(FLOW_VIEW_TAG, LiveFlowView);
