/**
 * Card styling through CSS custom properties (frameless / variables).
 *
 * CSS custom properties inherit through shadow DOM boundaries, so setting them
 * on a card's host element restyles every Home Assistant card inside it
 * (ha-card reads --ha-card-background, --ha-card-border-width, ...; Mushroom
 * reads --mush-*) without reaching into any card's internals.
 */

import type { LovelaceCardConfig } from "../ha-types";
import type { BarConfig } from "./style-templates";

/** Variables applied by `frameless: true`. */
export const FRAMELESS_VARIABLES: Readonly<Record<string, string>> = {
  "--ha-card-background": "transparent",
  "--card-background-color": "transparent",
  "--ha-card-border-width": "0px",
  "--ha-card-border-color": "transparent",
  "--ha-card-box-shadow": "none",
  "--ha-card-backdrop-filter": "none",
};

export interface CardStyleConfig {
  frameless?: boolean;
  variables?: Record<string, unknown>;
}

/**
 * Resolve the CSS custom properties for a card config.
 * Only `--name` keys with string/number values are accepted; names given
 * without the leading `--` get it added. `variables` win over `frameless`.
 */
export function cardStyleVariables(config: CardStyleConfig | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!config) return out;
  if (config.frameless === true) Object.assign(out, FRAMELESS_VARIABLES);
  const vars = config.variables;
  if (vars && typeof vars === "object" && !Array.isArray(vars)) {
    for (const [rawKey, rawValue] of Object.entries(vars)) {
      if (typeof rawValue !== "string" && typeof rawValue !== "number") continue;
      const key = rawKey.trim().startsWith("--") ? rawKey.trim() : `--${rawKey.trim()}`;
      if (!/^--[A-Za-z0-9_-]+$/.test(key)) continue;
      const value = String(rawValue).trim();
      if (value === "" || /[;{}]/.test(value)) continue;
      out[key] = value;
    }
  }
  return out;
}

/** Minimal element surface used to apply variables (lets tests pass a fake). */
export interface StyleTarget {
  style: {
    setProperty(name: string, value: string): void;
    removeProperty(name: string): string;
  };
}

/**
 * Apply `next` to the element and remove variables from `previous` that are no
 * longer present. Returns the applied set, to pass as `previous` next time.
 */
export function applyCardVariables(
  el: StyleTarget,
  next: Record<string, string>,
  previous: Record<string, string> = {},
): Record<string, string> {
  for (const key of Object.keys(previous)) {
    if (!(key in next)) el.style.removeProperty(key);
  }
  for (const [key, value] of Object.entries(next)) {
    if (previous[key] !== value) el.style.setProperty(key, value);
  }
  return { ...next };
}

/** live-style-card config: the wrapped card plus frameless / variables / bar. */
export type LiveStyleCardConfig = LovelaceCardConfig &
  CardStyleConfig & {
    card: LovelaceCardConfig;
    bar?: BarConfig;
    template_setup?: string;
  };

/** Validate a wrapper config; throws with a clear message (shown by HA as an error card). */
export function validateStyleCardConfig(config: unknown): LiveStyleCardConfig {
  if (!config || typeof config !== "object") throw new Error("Invalid configuration");
  const c = config as Record<string, unknown>;
  const card = c.card as Record<string, unknown> | undefined;
  if (!card || typeof card !== "object" || Array.isArray(card)) {
    throw new Error("[live-style-card] Missing required `card` (the card to wrap)");
  }
  if (typeof card.type !== "string" || card.type === "") {
    throw new Error("[live-style-card] `card.type` is required");
  }
  if (
    c.variables !== undefined &&
    (typeof c.variables !== "object" || Array.isArray(c.variables))
  ) {
    throw new Error("[live-style-card] `variables` must be a map of --name: value");
  }
  if (c.bar !== undefined && (!c.bar || typeof c.bar !== "object" || Array.isArray(c.bar))) {
    throw new Error("[live-style-card] `bar` must be a map (value, color, track, opacity, ...)");
  }
  if (c.bar !== undefined && (c.bar as Record<string, unknown>).value === undefined) {
    throw new Error("[live-style-card] `bar.value` is required (0-100, number or template)");
  }
  if (c.template_setup !== undefined && typeof c.template_setup !== "string") {
    throw new Error("[live-style-card] `template_setup` must be a string");
  }
  return config as LiveStyleCardConfig;
}
