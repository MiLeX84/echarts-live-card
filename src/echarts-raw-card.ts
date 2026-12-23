import { LitElement, css, html, nothing } from "lit";
import type { ECharts, EChartsOption, SetOptionOpts } from "echarts";
import type { HomeAssistant, LovelaceCardConfig } from "./ha-types";

import type { EchartsRawCardConfig, HistoryGenerator, StatisticsGenerator } from "./types";

import { containsHistoryToken } from "./tokens/guards";
import { deepResolveTokensAsync } from "./tokens/resolve";

import { minHistoryCacheSecondsInOptionTree } from "./history/cache-ttl";
import { fetchHistory } from "./history/fetch";
import { fetchStatistics } from "./statistics/fetch";
import { LruMap } from "./history/lru-map";

import {
  disposeChart,
  getAttachedInstance,
  getContainer,
  hasSize,
  initChart,
  safeResize,
} from "./echarts/instance";

import {
  collectLiveEntities,
  shouldUpdateForHassChange,
  snapshotFingerprints,
} from "./card/watched";
import { applyCardVariables, cardStyleVariables } from "./card/style-vars";
import {
  browserStorage,
  lastOptionStorageKey,
  loadLastOption,
  saveLastOption,
} from "./card/last-option-cache";
import {
  HOLD_EMPHASIS_MAX_MS,
  cacheLimitChars,
  normalizeTouchEmphasis,
  withEmphasisDisabled,
  type TouchEmphasis,
} from "./card/interaction";

/** How long a detached chart is kept before it is disposed (keep_chart_on_detach). */
const DETACHED_DISPOSE_MS = 10 * 60 * 1000;

/** Redraws caused by $entity/$data values inside the history cache window, at most this often. */
const LIVE_UPDATE_MIN_MS = 2_000;

/** Charts with $history/$statistics move on at least this often, even if no entity changes. */
const IDLE_REFRESH_MIN_MS = 5 * 60 * 1000;

/** Retry after a failed history/statistics request. */
const RETRY_MS = 15_000;

/* ------------------------------------------------------------------
 * Card
 * ------------------------------------------------------------------ */

/** HA rejects with plain `{code, message}` objects as well as with Errors. */
function errorText(err: unknown): string {
  const e = err as { message?: unknown; error?: unknown; body?: { message?: unknown } } | undefined;
  return String(e?.message ?? e?.body?.message ?? e?.error ?? err);
}

export class EchartsRawCard extends LitElement {
  public static getStubConfig(): Record<string, unknown> {
    return {
      option: {
        xAxis: { type: "category", data: ["Mon", "Tue", "Wed", "Thu", "Fri"] },
        yAxis: { type: "value" },
        series: [{ type: "bar", data: [12, 18, 9, 22, 15] }],
      },
    };
  }

  static properties = {
    hass: { attribute: false },
    _config: { state: true },
    _error: { state: true },
    _warning: { state: true },
    _loading: { state: true },
    _debugResolvedOptionText: { state: true },
  };

  public hass?: HomeAssistant;

  private _config?: EchartsRawCardConfig;
  private _error?: string;
  private _warning?: string;
  private _loading?: boolean;
  private _debugResolvedOptionText?: string;
  private _runId = 0;

  private _chart?: ECharts;
  private _resizeObserver?: ResizeObserver;

  // true once the current chart instance has had setOption applied —
  // gates resize/visibility handlers so they don't re-apply on every event
  private _chartHasOption = false;

  // renderer the current chart instance was created with
  private _chartRenderer?: "canvas" | "svg";

  private _isConnected = false;
  private _onVisibilityOrPageShow?: () => void;

  private _watchedEntities = new Set<string>();
  private _lastFingerprints = new Map<string, string>();

  // history cache — LRU-bounded to prevent unbounded growth on long-running dashboards
  private _historyCache = new LruMap<string, { ts: number; value: unknown; expiresAt: number }>(
    100,
  );

  // statistics cache — longer TTL, separate from history
  private _statisticsCache = new LruMap<string, { ts: number; value: unknown; expiresAt: number }>(
    50,
  );

  // prevent hass-driven re-fetch storms
  private _nextHistoryAllowedMs = 0;

  // entities read by $entity/$data tokens; these may redraw inside the history window
  private _liveEntities = new Set<string>();
  private _nextLiveAllowedMs = 0;

  // re-runs charts with fetched data when nothing else does (idle entity, failed request)
  private _refreshTimer?: ReturnType<typeof setTimeout>;

  // track current ECharts theme ("dark" | undefined)
  private _echartsTheme: string | undefined;

  // next setOption must replace everything (new config / explicit cache key)
  private _forceFullOption = true;

  // pending dispose of a chart kept alive while detached
  private _detachedDisposeTimer?: ReturnType<typeof setTimeout>;

  // keep_tooltip: last pointer position on the chart and whether a tooltip is open
  private _lastPointer?: { x: number; y: number };
  private _tooltipOpen = false;

  // touch_emphasis "hold": listeners on the container + safety timer
  private _holdWiredEl?: HTMLElement;
  private _holdTimer?: ReturnType<typeof setTimeout>;
  private _onHoldScroll?: () => void;

  // frameless / variables currently applied to the host
  private _appliedVars: Record<string, string> = {};

  public setConfig(config: LovelaceCardConfig): void {
    if (!config) throw new Error("Invalid configuration");
    if (!("option" in config)) throw new Error("Missing required `option`");

    this._config = { height: "300px", renderer: "canvas", ...config } as EchartsRawCardConfig;

    this._error = undefined;
    this._warning = undefined;
    this._loading = false;
    this._debugResolvedOptionText = undefined;
    this._watchedEntities.clear();
    this._lastFingerprints.clear();
    this._liveEntities = collectLiveEntities(this._config.option);
    this._nextLiveAllowedMs = 0;
    this._clearRefreshTimer();
    // a run still waiting for data belongs to the previous config
    this._runId++;

    // reset throttle on config change
    this._nextHistoryAllowedMs = 0;

    this._forceFullOption = true;

    // frameless / variables: CSS custom properties on the host
    this._appliedVars = applyCardVariables(
      this,
      cardStyleVariables(this._config),
      this._appliedVars,
    );
  }

  /** Effective live options with their defaults. */
  private _liveOptions(): {
    showLoading: boolean;
    keepChartOnDetach: boolean;
    cacheLastChart: boolean;
    cacheMaxChars: number;
    cacheStorage: "local" | "session";
    updateMode: "merge" | "replace";
    keepTooltip: boolean;
    touchEmphasis: TouchEmphasis;
  } {
    const cfg = this._config;
    return {
      showLoading: cfg?.show_loading === true,
      keepChartOnDetach: cfg?.keep_chart_on_detach !== false,
      cacheLastChart: cfg?.cache_last_chart !== false,
      cacheMaxChars: cacheLimitChars(cfg?.cache_max_kb),
      cacheStorage: cfg?.cache_storage === "session" ? "session" : "local",
      updateMode: cfg?.update_mode === "replace" ? "replace" : "merge",
      keepTooltip: cfg?.keep_tooltip !== false,
      touchEmphasis: normalizeTouchEmphasis(cfg?.touch_emphasis),
    };
  }

  /** Track pointer + tooltip state on a new chart instance (keep_tooltip). */
  private _wireChart(chart: ECharts): void {
    this._tooltipOpen = false;
    try {
      const zr = chart.getZr();
      const remember = (e: { offsetX?: number; offsetY?: number }) => {
        if (typeof e.offsetX === "number" && typeof e.offsetY === "number") {
          this._lastPointer = { x: e.offsetX, y: e.offsetY };
        }
      };
      zr.on("mousemove", remember);
      zr.on("mousedown", remember);
      zr.on("click", remember);
      chart.on("showTip", () => {
        this._tooltipOpen = true;
      });
      chart.on("hideTip", () => {
        this._tooltipOpen = false;
      });
      chart.on("globalout", () => {
        this._tooltipOpen = false;
      });
    } catch {
      // older/odd instances: keep_tooltip simply does nothing
    }
  }

  /** touch_emphasis "hold": clear any highlight when the finger lifts or the page scrolls. */
  private _wireHoldEmphasis(el: HTMLElement): void {
    if (this._holdWiredEl === el) return;
    this._holdWiredEl = el;
    const clear = () => {
      if (this._holdTimer !== undefined) clearTimeout(this._holdTimer);
      this._holdTimer = undefined;
      if (this._liveOptions().touchEmphasis !== "hold" || !this._chart) return;
      try {
        this._chart.dispatchAction({ type: "downplay" });
      } catch {
        // ignore
      }
    };
    const clearSoon = () => setTimeout(clear, 0);
    el.addEventListener(
      "touchstart",
      () => {
        if (this._holdTimer !== undefined) clearTimeout(this._holdTimer);
        this._holdTimer = setTimeout(clear, HOLD_EMPHASIS_MAX_MS);
      },
      { passive: true },
    );
    el.addEventListener("touchend", clearSoon, { passive: true });
    el.addEventListener("touchcancel", clearSoon, { passive: true });
    this._onHoldScroll = clearSoon;
    this._listenHoldScroll();
  }

  /** The scroll listener sits on window, so it must go when the card leaves the page. */
  private _listenHoldScroll(): void {
    if (!this._onHoldScroll) return;
    window.addEventListener("scroll", this._onHoldScroll, { passive: true, capture: true });
  }

  private _clearRefreshTimer(): void {
    if (this._refreshTimer !== undefined) clearTimeout(this._refreshTimer);
    this._refreshTimer = undefined;
  }

  private _scheduleRefresh(ms: number): void {
    this._clearRefreshTimer();
    if (!this._isConnected) return;
    this._refreshTimer = setTimeout(() => {
      this._refreshTimer = undefined;
      if (!this._isConnected) return;
      if (document.hidden) this._scheduleRefresh(ms);
      else this._applyOption();
    }, ms);
  }

  private _lastOptionKey(): string | undefined {
    return lastOptionStorageKey(this._config?.option, this._config?.cache_key);
  }

  /**
   * Draw the last cached chart (no animation) on a chart instance that has no
   * option yet, so the card never shows an empty tile while data loads.
   */
  private _restoreLastOption(): void {
    if (this._chartHasOption || !this._chart) return;
    if (!this._liveOptions().cacheLastChart) return;

    const cached = loadLastOption(
      browserStorage(this._liveOptions().cacheStorage),
      this._lastOptionKey(),
    );
    if (!cached) return;

    try {
      const animation = typeof cached.animation === "boolean" ? cached.animation : true;
      this._chart.setOption({ ...cached, animation: false } as unknown as EChartsOption, {
        notMerge: true,
      });
      this._chart.setOption({ animation });
      this._chartHasOption = true;
      // A hash-derived key guarantees the snapshot came from this exact config,
      // so the first fresh update can merge into it. An explicit cache_key does not.
      this._forceFullOption = Boolean(this._config?.cache_key);
    } catch {
      // ignore: a broken snapshot must never block the real render
    }
  }

  private _clearDetachedDisposeTimer(): void {
    if (this._detachedDisposeTimer !== undefined) {
      clearTimeout(this._detachedDisposeTimer);
      this._detachedDisposeTimer = undefined;
    }
  }

  private _disposeChartNow(): void {
    disposeChart(this._chart);
    this._chart = undefined;
    this._chartHasOption = false;
  }

  private _configuredHeightPx(): number {
    const px = Number.parseInt(this._config?.height ?? "300", 10);
    return Number.isFinite(px) && px > 0 ? px : 300;
  }

  // Masonry view: 1 unit ≈ 50px
  public getCardSize(): number {
    return Math.ceil(this._configuredHeightPx() / 50) + (this._config?.title ? 1 : 0);
  }

  // Sections view: 1 row ≈ 56px + 8px gap
  public getGridOptions(): { rows: number; columns: number; min_rows: number } {
    const rows = Math.max(2, Math.round((this._configuredHeightPx() + 8) / 64));
    return { rows, columns: 12, min_rows: 2 };
  }

  private _debugFlags(): {
    showResolvedOption: boolean;
    logResolvedOption: boolean;
    maxChars: number;
  } {
    const dbg = this._config?.debug;

    // default: off
    if (!dbg) return { showResolvedOption: false, logResolvedOption: false, maxChars: 50_000 };

    // debug: true => enable both
    if (dbg === true)
      return { showResolvedOption: true, logResolvedOption: true, maxChars: 50_000 };

    const showResolvedOption = dbg.show_resolved_option ?? false;
    const logResolvedOption = dbg.log_resolved_option ?? false;
    const maxChars =
      typeof dbg.max_chars === "number" && dbg.max_chars > 0 ? dbg.max_chars : 50_000;
    return { showResolvedOption, logResolvedOption, maxChars };
  }

  private _safeStringify(value: unknown, maxChars: number): string {
    // Track ancestors (the current path), not all visited objects — a shared
    // non-circular reference must serialize normally, not as "[Circular]".
    const ancestors: object[] = [];

    const json = JSON.stringify(
      value,
      function (this: unknown, _key, v) {
        if (typeof v === "bigint") return v.toString();
        if (typeof v === "function") return "[Function]";
        if (typeof v === "object" && v !== null) {
          while (ancestors.length > 0 && ancestors[ancestors.length - 1] !== this) {
            ancestors.pop();
          }
          if (ancestors.includes(v as object)) return "[Circular]";
          ancestors.push(v as object);
        }
        return v;
      },
      2,
    );

    if (json.length <= maxChars) return json;
    return `${json.slice(0, maxChars)}\n\n… [truncated: ${json.length - maxChars} chars omitted]`;
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this._isConnected = false;

    if (this._onVisibilityOrPageShow) {
      window.removeEventListener("pageshow", this._onVisibilityOrPageShow);
      document.removeEventListener("visibilitychange", this._onVisibilityOrPageShow);
      this._onVisibilityOrPageShow = undefined;
    }

    this._resizeObserver?.disconnect();
    this._resizeObserver = undefined;
    this._clearRefreshTimer();
    if (this._onHoldScroll) {
      window.removeEventListener("scroll", this._onHoldScroll, { capture: true });
    }

    this._clearDetachedDisposeTimer();
    if (this._liveOptions().keepChartOnDetach && this._chart) {
      // Keep the drawn chart so a view switch back shows it immediately.
      // Dispose later if the card never comes back (removed for good).
      this._detachedDisposeTimer = setTimeout(() => {
        this._detachedDisposeTimer = undefined;
        if (!this._isConnected) this._disposeChartNow();
      }, DETACHED_DISPOSE_MS);
    } else {
      this._disposeChartNow();
    }

    this._runId++;
  }

  connectedCallback(): void {
    super.connectedCallback();
    this._isConnected = true;
    this._clearDetachedDisposeTimer();
    this._listenHoldScroll();

    // HA moves card elements in the DOM (masonry column shuffles, view/dashboard
    // switches), which runs disconnectedCallback → connectedCallback on the SAME
    // element. disconnectedCallback tears down the chart, the ResizeObserver and
    // any in-flight fetch, but Lit only ever runs firstUpdated once — so we must
    // fully re-arm here or the card stays blank until something else pokes it.
    this._loading = false;
    this._nextHistoryAllowedMs = 0;

    if (this.hasUpdated) {
      void this.updateComplete.then(() => {
        if (!this._isConnected) return;
        this._setupResizeObserver();
        this._syncChartWithContainer();
        // A chart kept while detached still shows old data and has no refresh timer.
        if (this._chartHasOption && this._loading !== true) this._applyOption();
      });
    }

    // When navigating between Lovelace views, cards can be kept alive and become
    // hidden/shown without a full disconnect. ECharts frequently needs an
    // explicit resize once the element is visible again; otherwise it can render
    // as a blank canvas/SVG.
    if (!this._onVisibilityOrPageShow) {
      this._onVisibilityOrPageShow = () => {
        if (!this._isConnected) return;
        this._syncChartWithContainer();
      };

      window.addEventListener("pageshow", this._onVisibilityOrPageShow);
      document.addEventListener("visibilitychange", this._onVisibilityOrPageShow);
    }
  }

  // HA dark-mode helpers
  private _isHassDarkMode(hass: HomeAssistant | undefined): boolean {
    return Boolean(hass?.themes?.darkMode);
  }

  private _desiredEchartsTheme(hass: HomeAssistant | undefined): string | undefined {
    // ECharts built-in theme: "dark". Light is default (undefined)
    return this._isHassDarkMode(hass) ? "dark" : undefined;
  }

  // ---- NEW: size-safe init helpers ---------------------------------

  private _getContainer(): HTMLDivElement | null {
    return getContainer(this.renderRoot as ShadowRoot);
  }

  private _hasSize(el: HTMLElement): boolean {
    return hasSize(el);
  }

  private _ensureChart(): void {
    const el = this._getContainer();
    if (!el) return;

    // If element isn't laid out yet, wait for ResizeObserver
    if (!this._hasSize(el)) return;

    // If a chart instance is already bound to this DOM node, reuse it.
    const existing = getAttachedInstance(el);
    if (existing) {
      this._chart = existing;
      return;
    }

    // Create a new instance
    this._echartsTheme = this._desiredEchartsTheme(this.hass);
    this._chartRenderer = this._config?.renderer ?? "canvas";
    this._chart = initChart(el, this._echartsTheme, this._chartRenderer);
    this._wireChart(this._chart);
    this._wireHoldEmphasis(el);
    this._chartHasOption = false;
  }

  private _recreateChartForTheme(): void {
    const el = this._getContainer();
    if (!el) return;

    // If not laid out, drop chart; observer will recreate later when size returns.
    if (!this._hasSize(el)) {
      disposeChart(this._chart);
      this._chart = undefined;
      this._chartHasOption = false;
      this._echartsTheme = this._desiredEchartsTheme(this.hass);
      return;
    }

    // Dispose old instance
    disposeChart(this._chart);
    this._chart = undefined;
    this._chartHasOption = false;

    // Create new instance safely
    this._ensureChart();

    if (this._chart) {
      safeResize(this._chart, el);
    }
  }

  private _setupResizeObserver(): void {
    if (this._resizeObserver) return;

    const el = this._getContainer();
    if (!el) return;

    this._resizeObserver = new ResizeObserver(() => this._syncChartWithContainer());
    this._resizeObserver.observe(el);
  }

  /**
   * Bring the chart in line with the container's current layout state:
   * create it if size just appeared, resize it, and (re-)apply the option
   * if this instance has never received one. Safe to call from anywhere —
   * runId cancellation and the _chartHasOption gate make it idempotent.
   */
  private _syncChartWithContainer(): void {
    const el = this._getContainer();
    if (!el) return;

    // Ensure we have a chart once size exists
    this._ensureChart();

    // If we still don't have one (because size is 0), stop here
    if (!this._chart) return;

    // If size is 0, DO NOT call resize()
    if (!this._hasSize(el)) return;

    safeResize(this._chart, el);
    // If safeResize disposed it (due to an exception), drop reference.
    if (!getAttachedInstance(el)) {
      this._chart = undefined;
      this._chartHasOption = false;
      return;
    }

    // Apply the option only when this chart instance doesn't have one yet
    // (fresh init, or recreated after teardown) — never on plain resizes,
    // which would restart animations and re-resolve tokens needlessly.
    if (!this._chartHasOption && this._config?.option) {
      this._restoreLastOption();
      this._applyOption();
    }
  }

  protected firstUpdated(): void {
    // If debug is enabled, log once early so users can confirm config is being read.
    // (applyOption can be deferred until the container has a real size.)
    if (this._config?.debug) {
      console.info("[echarts-raw-card] debug enabled:", this._config.debug);
    }

    this._setupResizeObserver();

    // Try once now (may no-op if 0×0)
    this._syncChartWithContainer();
  }

  protected updated(changed: Map<string, unknown>): void {
    if (changed.has("_config")) {
      // Recreate the chart only if the renderer changed (init opts include
      // renderer); otherwise setOption(notMerge) below replaces everything.
      // Also, ensure chart exists (config can arrive before layout).
      const renderer = this._config?.renderer ?? "canvas";
      if (this._chart && renderer !== this._chartRenderer) {
        this._recreateChartForTheme();
      } else {
        this._ensureChart();
      }

      this._restoreLastOption();
      this._applyOption();
      return;
    }

    if (changed.has("hass")) {
      // Detect HA theme (dark/light) switch and recreate ECharts instance
      const nextTheme = this._desiredEchartsTheme(this.hass);
      if (nextTheme !== this._echartsTheme) {
        this._recreateChartForTheme();
        this._restoreLastOption();
        this._applyOption();
        return;
      }

      // While a $history option is currently loading, don't restart due to hass churn.
      if (this._loading && this._config?.option && containsHistoryToken(this._config.option)) {
        return;
      }

      // If the card contains $history, do NOT continuously re-run on hass churn;
      // only allow once per cache window (minimum of all cache_seconds tokens).
      if (this._config?.option && containsHistoryToken(this._config.option)) {
        const now = Date.now();
        if (now < this._nextHistoryAllowedMs) {
          // Fetched data comes from the cache here; only live values are new.
          if (
            now >= this._nextLiveAllowedMs &&
            shouldUpdateForHassChange(this.hass, this._liveEntities, this._lastFingerprints)
          ) {
            this._applyOption();
          }
          return;
        }
      }

      if (shouldUpdateForHassChange(this.hass, this._watchedEntities, this._lastFingerprints)) {
        this._applyOption();
      }
    }
  }

  private async _fetchHistory(
    spec: HistoryGenerator["$history"],
    warnings: string[],
  ): Promise<unknown> {
    if (!this.hass) return [];

    try {
      return await fetchHistory({
        hass: this.hass,
        spec,
        watchedEntities: this._watchedEntities,
        cache: this._historyCache,
        nowMs: Date.now(),
      });
    } catch (err) {
      const e = err as Error & { code?: string };
      if (e?.code === "ECHARTS_RAW_CARD_INVALID_HISTORY_TIME") {
        // Non-fatal: drop this $history value, keep rendering the rest of the option.
        warnings.push(e.message);

        // Both modes (points or series) are arrays.
        return [];
      }
      throw err;
    }
  }

  private async _fetchStatistics(
    spec: StatisticsGenerator["$statistics"],
    warnings: string[],
  ): Promise<unknown> {
    if (!this.hass) return [];

    try {
      return await fetchStatistics({
        hass: this.hass,
        spec,
        watchedEntities: this._watchedEntities,
        cache: this._statisticsCache,
        nowMs: Date.now(),
      });
    } catch (err) {
      // Same as history: a dropped connection must not empty a chart that shows data.
      if (this._chartHasOption) throw err;
      warnings.push(errorText(err));
      this._scheduleRefresh(RETRY_MS);
      return [];
    }
  }

  private _idleRefreshMs(option: unknown): number {
    return Math.max(IDLE_REFRESH_MIN_MS, minHistoryCacheSecondsInOptionTree(option) * 1000);
  }

  private _applyOption(): void {
    void this._applyOptionAsync();
  }

  private _findFunctions(value: unknown, path = "option"): string[] {
    const out: string[] = [];
    const seen = new WeakSet<object>();

    const walk = (v: unknown, p: string) => {
      if (typeof v === "function") {
        out.push(p);
        return;
      }
      if (typeof v !== "object" || v === null) return;
      // Path-based cycle guard: shared (non-circular) subtrees still get walked.
      if (seen.has(v as object)) return;
      seen.add(v as object);

      if (Array.isArray(v)) {
        v.forEach((item, idx) => walk(item, `${p}[${idx}]`));
      } else {
        for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
          walk(child, `${p}.${k}`);
        }
      }

      seen.delete(v as object);
    };

    walk(value, path);
    return out;
  }

  private async _applyOptionAsync(): Promise<void> {
    const hass = this.hass;
    const config = this._config;

    if (!config?.option) return;

    // If container isn't laid out yet, wait for ResizeObserver to call again.
    const el = this._getContainer();
    if (!el || !this._hasSize(el)) return;

    // Ensure we have a valid chart instance
    this._ensureChart();
    if (!this._chart) return;

    const runId = ++this._runId;

    const needsHistory = containsHistoryToken(config.option);

    // optimistic throttle BEFORE awaiting history fetch, so hass churn can't restart mid-flight
    if (needsHistory) {
      const ttl = minHistoryCacheSecondsInOptionTree(config.option) * 1000;
      this._nextHistoryAllowedMs = Date.now() + ttl;
      this._loading = true;
    }
    this._nextLiveAllowedMs = Date.now() + LIVE_UPDATE_MIN_MS;
    if (needsHistory) this._scheduleRefresh(this._idleRefreshMs(config.option));

    const warnings: string[] = [];
    const watched = new Set<string>();
    let resolvedOk = false;

    try {
      const resolved = (await deepResolveTokensAsync(
        config.option,
        hass,
        watched,
        async (spec) => this._fetchHistory(spec, warnings),
        async (spec) => this._fetchStatistics(spec, warnings),
      )) as EChartsOption;

      // cancelled/replaced
      if (runId !== this._runId) return;

      // chart might have been recreated while we awaited history
      this._ensureChart();
      if (!this._chart) return;

      resolvedOk = true;
      this._watchedEntities = watched;

      const opt = resolved as Record<string, unknown>;
      const option: EChartsOption =
        opt && Object.prototype.hasOwnProperty.call(opt, "backgroundColor")
          ? resolved
          : ({ backgroundColor: "transparent", ...resolved } as EChartsOption);

      // YAML card configs can't express real JS functions; users often paste
      // `(p) => ...` expecting it to work. If we detect any functions, surface
      // a clear warning because ECharts can fail silently and render blank.
      const fnPaths = this._findFunctions(option);
      if (fnPaths.length > 0) {
        const msg =
          `This card config contains JavaScript functions at: ${fnPaths.join(", ")}. ` +
          `Home Assistant YAML config does not support real function values inside the ` +
          `ECharts option. Use string templates supported by ECharts, or move advanced ` +
          `formatting into a token/transform. Disabling those functions should make the ` +
          `chart render.`;

        warnings.push(`[echarts-raw-card] ${msg}`);

        if (this._debugFlags().logResolvedOption) {
          console.warn("[echarts-raw-card]", msg);
        }
      }

      // Debug: store and/or log the *resolved* option (after token resolution)
      const dbg = this._debugFlags();
      if (dbg.showResolvedOption || dbg.logResolvedOption) {
        const text = this._safeStringify(option, dbg.maxChars);
        this._debugResolvedOptionText = text;
        if (dbg.logResolvedOption) {
          console.debug("[echarts-raw-card] resolved option:", option);
        }
      } else {
        this._debugResolvedOptionText = undefined;
      }

      // "merge": once this instance shows the current config, a refresh only
      // swaps the series data — no full redraw, no re-animation from zero.
      const live = this._liveOptions();
      const mergeUpdate =
        live.updateMode === "merge" && this._chartHasOption && !this._forceFullOption;
      const opts: SetOptionOpts = mergeUpdate
        ? { replaceMerge: ["series"], lazyUpdate: true }
        : { notMerge: true, lazyUpdate: true };

      // keep_tooltip: remember an open tooltip before the update may close it
      const reopenAt =
        live.keepTooltip && mergeUpdate && this._tooltipOpen ? this._lastPointer : undefined;

      const finalOption = live.touchEmphasis === "off" ? withEmphasisDisabled(option) : option;
      this._chart.setOption(finalOption, opts);
      this._chartHasOption = true;
      this._forceFullOption = false;
      if (live.cacheLastChart) {
        saveLastOption(
          browserStorage(live.cacheStorage),
          this._lastOptionKey(),
          finalOption,
          live.cacheMaxChars,
        );
      }
      if (reopenAt) {
        const chart = this._chart;
        // after the lazy update has rendered; showTip by position picks the point
        // now under the pointer, i.e. the same time/category with fresh values
        setTimeout(() => {
          if (chart !== this._chart || chart.isDisposed()) return;
          try {
            chart.dispatchAction({ type: "showTip", x: reopenAt.x, y: reopenAt.y });
          } catch {
            // ignore
          }
        }, 50);
      }
      snapshotFingerprints(hass, this._watchedEntities, this._lastFingerprints);
      // Set once, at the end: clearing them first made the card jump on every refresh.
      this._error = undefined;
      this._warning = warnings.length > 0 ? warnings.join("\n") : undefined;

      // Resize once after setting option (helps when HA lays out late)
      safeResize(this._chart, el);
    } catch (err) {
      // A run that was replaced (new config, card moved) must not touch the current chart.
      if (runId !== this._runId) return;

      const msg = errorText(err);
      if (!resolvedOk) {
        // Data could not be fetched: keep what is on screen and try again soon.
        this._watchedEntities = watched;
        this._scheduleRefresh(RETRY_MS);
        if (this._chartHasOption) {
          console.warn("[echarts-raw-card] refresh failed, keeping the last chart:", err);
          return;
        }
        this._warning = `Could not load data (${msg}). Trying again.`;
        return;
      }
      this._error = msg;

      // DO NOT clear() here; it can wedge ECharts into a blank state during resize/layout churn.
      // If you want a hard reset, dispose and let the ResizeObserver recreate it.
      disposeChart(this._chart);
      this._chart = undefined;
      this._chartHasOption = false;

      console.error("[echarts-raw-card] applyOption error:", err);
    } finally {
      if (runId === this._runId) {
        this._loading = false;
      }
    }
  }

  protected render() {
    if (!this._config) return nothing;
    const title = (this._config.title as string | undefined) ?? "";
    const dbg = this._debugFlags();

    return html`
      <ha-card>
        ${title ? html`<div class="header">${title}</div>` : nothing}
        ${this._error
          ? html`
              <div class="error">
                <div class="error-title">ECharts configuration error</div>
                <pre class="error-details">${this._error}</pre>
              </div>
            `
          : nothing}
        ${this._warning
          ? html`
              <div class="warning">
                <div class="warning-title">Warning</div>
                <pre class="warning-details">${this._warning}</pre>
              </div>
            `
          : nothing}

        <div class="wrap" style="height: ${this._config.height ?? "300px"}">
          <div class="echarts-container"></div>
          ${this._loading && this._liveOptions().showLoading
            ? html`
                <div class="loading">
                  <div class="spinner"></div>
                  <div class="loading-text">Loading…</div>
                </div>
              `
            : nothing}
        </div>

        ${dbg.showResolvedOption && this._debugResolvedOptionText
          ? html`
              <details class="debug">
                <summary>Debug: resolved ECharts option</summary>
                <div class="debug-hint">Tip: open this card in the editor and copy from below.</div>
                <pre class="debug-pre">${this._debugResolvedOptionText}</pre>
              </details>
            `
          : nothing}
      </ha-card>
    `;
  }

  static styles = css`
    :host {
      display: block;
    }
    ha-card {
      overflow: hidden;
    }
    .header {
      padding: 12px 16px 0 16px;
      font-size: 16px;
      font-weight: 600;
    }

    .wrap {
      position: relative;
      width: 100%;
      min-height: 120px;
    }

    .echarts-container {
      width: 100%;
      height: 100%;
      min-height: 120px;
    }

    .loading {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      background: color-mix(in srgb, var(--card-background-color) 70%, transparent);
      backdrop-filter: blur(2px);
    }
    .spinner {
      width: 18px;
      height: 18px;
      border-radius: 999px;
      border: 2px solid color-mix(in srgb, var(--primary-text-color) 30%, transparent);
      border-top-color: var(--primary-text-color);
      animation: spin 0.9s linear infinite;
    }
    .loading-text {
      font-size: 13px;
      opacity: 0.8;
    }
    @keyframes spin {
      to {
        transform: rotate(360deg);
      }
    }

    .error {
      margin: 12px 16px 0 16px;
      padding: 10px 12px;
      border-radius: 10px;
      border: 1px solid var(--error-color);
      background: color-mix(in srgb, var(--error-color) 10%, transparent);
    }
    .error-title {
      font-weight: 600;
      margin-bottom: 6px;
    }
    .error-details {
      margin: 0;
      white-space: pre-wrap;
      word-break: break-word;
      font-family: var(
        --code-font-family,
        ui-monospace,
        SFMono-Regular,
        Menlo,
        Monaco,
        Consolas,
        "Liberation Mono",
        "Courier New",
        monospace
      );
      font-size: 12px;
      line-height: 1.35;
    }

    .warning {
      margin: 12px 16px 0 16px;
      padding: 10px 12px;
      border-radius: 10px;
      border: 1px solid var(--warning-color, #b26a00);
      background: color-mix(in srgb, var(--warning-color, #b26a00) 10%, transparent);
    }
    .warning-title {
      font-weight: 600;
      margin-bottom: 6px;
    }
    .warning-details {
      margin: 0;
      white-space: pre-wrap;
      word-break: break-word;
      font-family: var(
        --code-font-family,
        ui-monospace,
        SFMono-Regular,
        Menlo,
        Monaco,
        Consolas,
        "Liberation Mono",
        "Courier New",
        monospace
      );
      font-size: 12px;
      line-height: 1.35;
      opacity: 0.9;
    }

    details.debug {
      margin: 10px 16px 14px 16px;
      padding: 10px 12px;
      border-radius: 10px;
      border: 1px solid color-mix(in srgb, var(--primary-text-color) 18%, transparent);
      background: color-mix(in srgb, var(--card-background-color) 85%, #000 0%);
    }
    details.debug > summary {
      cursor: pointer;
      user-select: none;
      font-weight: 600;
    }
    .debug-hint {
      margin-top: 6px;
      font-size: 12px;
      opacity: 0.75;
    }
    .debug-pre {
      margin: 10px 0 0 0;
      max-height: 320px;
      overflow: auto;
      white-space: pre;
      font-family: var(
        --code-font-family,
        ui-monospace,
        SFMono-Regular,
        Menlo,
        Monaco,
        Consolas,
        "Liberation Mono",
        "Courier New",
        monospace
      );
      font-size: 12px;
      line-height: 1.35;
    }
  `;
}

// Register element (no decorators)
export const CARD_TAG = "echarts-live-card";
if (!customElements.get(CARD_TAG)) {
  customElements.define(CARD_TAG, EchartsRawCard);
}

declare global {
  interface HTMLElementTagNameMap {
    "echarts-live-card": EchartsRawCard;
  }
}
