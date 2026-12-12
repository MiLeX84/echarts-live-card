/**
 * Jinja templates for live-style-card (variables + bar).
 *
 * All templated values of one card are rendered by Home Assistant in ONE
 * `render_template` subscription: each value is captured in a `{% set %}`
 * block and the template returns a single JSON object. HA only re-renders when
 * an entity used by the template changes (or once a minute with `now()`).
 */

export const TEMPLATE_RE = /\{\{|\{%/;

export function isTemplate(value: unknown): value is string {
  return typeof value === "string" && TEMPLATE_RE.test(value);
}

/** CSS value accepted for a custom property (no declaration/rule breakout). */
export function sanitizeCssValue(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const out = String(value).trim();
  if (out === "" || /[;{}]/.test(out)) return undefined;
  return out;
}

export function normalizeVarName(raw: string): string | undefined {
  const key = raw.trim().startsWith("--") ? raw.trim() : `--${raw.trim()}`;
  return /^--[A-Za-z0-9_-]+$/.test(key) ? key : undefined;
}

export interface BarConfig {
  value?: number | string;
  color?: string;
  track?: string;
  opacity?: number | string;
  height?: number;
  inset?: number;
  bottom?: number;
  radius?: number;
}

/** Bar fields that may hold a template. */
export const BAR_TEMPLATE_FIELDS = ["value", "color", "track", "opacity"] as const;
type BarTemplateField = (typeof BAR_TEMPLATE_FIELDS)[number];

export interface TemplateSource {
  variables?: Record<string, unknown>;
  bar?: BarConfig;
  template_setup?: string;
}

/**
 * Collect every templated value, keyed `var:--name` or `bar:field`.
 * Returns an empty object when nothing is templated (no subscription needed).
 */
export function collectTemplates(cfg: TemplateSource): Record<string, string> {
  const out: Record<string, string> = {};
  const vars = cfg.variables;
  if (vars && typeof vars === "object" && !Array.isArray(vars)) {
    for (const [raw, value] of Object.entries(vars)) {
      const name = normalizeVarName(raw);
      if (name && isTemplate(value)) out[`var:${name}`] = value;
    }
  }
  const bar = cfg.bar;
  if (bar && typeof bar === "object") {
    for (const field of BAR_TEMPLATE_FIELDS) {
      const value = bar[field];
      if (isTemplate(value)) out[`bar:${field}`] = value;
    }
  }
  return out;
}

/** Build the single combined template, or undefined when there is nothing to render. */
export function composeTemplate(
  entries: Record<string, string>,
  setup?: string,
): string | undefined {
  const keys = Object.keys(entries);
  if (keys.length === 0) return undefined;
  const parts: string[] = [];
  if (typeof setup === "string" && setup.trim() !== "") parts.push(setup);
  keys.forEach((key, i) => parts.push(`{% set _lsc${i} %}${entries[key]}{% endset %}`));
  const dict = keys.map((key, i) => `${JSON.stringify(key)}: _lsc${i} | trim`).join(", ");
  parts.push(`{{ {${dict}} | to_json }}`);
  return parts.join("");
}

/** Read HA's render result (JSON text, or an already parsed object) into key -> string. */
export function parseTemplateResult(result: unknown): Record<string, string> {
  let obj: unknown = result;
  if (typeof result === "string") {
    try {
      obj = JSON.parse(result);
    } catch {
      return {};
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    if (typeof value === "string" || typeof value === "number") out[key] = String(value).trim();
  }
  return out;
}

/** Templated variables from a render result, sanitized. */
export function renderedVariables(rendered: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(rendered)) {
    if (!key.startsWith("var:")) continue;
    const css = sanitizeCssValue(value);
    if (css !== undefined) out[key.slice(4)] = css;
  }
  return out;
}

export interface BarState {
  percent: number;
  color: string;
  track: string;
  opacity: number;
  height: number;
  inset: number;
  bottom: number;
  radius: number;
}

function num(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Resolve the bar from config + rendered templates. Undefined when no bar is
 * configured, or its templated value has not rendered yet.
 */
export function resolveBar(
  bar: BarConfig | undefined,
  rendered: Record<string, string>,
): BarState | undefined {
  if (!bar || typeof bar !== "object") return undefined;
  const pick = (field: BarTemplateField): unknown =>
    isTemplate(bar[field]) ? rendered[`bar:${field}`] : bar[field];
  const rawValue = pick("value");
  if (rawValue === undefined) return undefined;
  const percent = Math.min(100, Math.max(0, num(rawValue, 0)));
  return {
    percent,
    color: sanitizeCssValue(pick("color")) ?? "var(--primary-color)",
    track: sanitizeCssValue(pick("track")) ?? "rgba(255,255,255,.10)",
    opacity: Math.min(1, Math.max(0, num(pick("opacity"), 1))),
    height: Math.max(1, num(bar.height, 6)),
    inset: Math.max(0, num(bar.inset, 16)),
    bottom: Math.max(0, num(bar.bottom, 10)),
    radius: Math.max(0, num(bar.radius, 3)),
  };
}
