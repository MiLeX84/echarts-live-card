import { CARD_TAG } from "./echarts-raw-card";
import { STYLE_CARD_TAG } from "./style-card";
import { WINDY_CARD_TAG } from "./windy-card";
import { MET_CARD_TAG } from "./met-eireann-card";
import "./flow-view"; // a view `type`, so no card-picker entry
import { GLANCE_CARD_TAG } from "./glance-card";
import { ROOMS_CARD_TAG } from "./rooms-card";
import { TILES_CARD_TAG } from "./tiles-card";

// Console banner (similar vibe to other HA custom cards)
(() => {
  const name = "ECharts Live Card";
  // injected from package.json at build time (vite.config.ts `define`)
  const version = typeof __CARD_VERSION__ !== "undefined" ? __CARD_VERSION__ : "dev";
  const badgeStyle =
    "background:#1f2937;color:#fff;padding:2px 8px;border-radius:999px;font-weight:600;";
  const nameStyle =
    "background:#111827;color:#fff;padding:2px 8px;border-radius:6px 0 0 6px;font-weight:700;";
  const verStyle =
    "background:#374151;color:#fff;padding:2px 8px;border-radius:0 6px 6px 0;font-weight:700;";

  // One line banner
  console.info(`%c${name}%c v${version}`, nameStyle, verStyle);

  // Optional extra line (like many cards do)
  console.info(`%cLoaded`, badgeStyle);
})();

// Register for Lovelace custom cards list
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- HA global window.customCards is untyped
(window as any).customCards = (window as any).customCards || [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- HA global window.customCards is untyped
(window as any).customCards.push({
  type: CARD_TAG,
  name: "ECharts Live Card",
  description:
    "Raw Apache ECharts options with live Home Assistant data — no loading overlay, no blank tiles.",
  documentationURL: "https://github.com/MiLeX84/echarts-live-card",
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- HA global window.customCards is untyped
(window as any).customCards.push({
  type: STYLE_CARD_TAG,
  name: "Live Style Card",
  description:
    "Wraps any card and styles it with CSS variables: frameless (no background, border, shadow) and custom --variables.",
  documentationURL: "https://github.com/MiLeX84/echarts-live-card#live-style-card",
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- HA global window.customCards is untyped
(window as any).customCards.push({
  type: WINDY_CARD_TAG,
  name: "Windy Live Card",
  description:
    "Windy.com embed map with a reset button and a scroll lock (page scrolls past the map until unlocked).",
  documentationURL: "https://github.com/MiLeX84/echarts-live-card#windy-live-card",
});
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- HA global window.customCards is untyped
(window as any).customCards.push({
  type: MET_CARD_TAG,
  name: "Met Éireann Live Card",
  description:
    "met.ie-style hourly strip, day row and Met Éireann warnings (current and upcoming) for a weather entity.",
  documentationURL: "https://github.com/MiLeX84/echarts-live-card#met-%C3%A9ireann-live-card",
});
for (const [type, name, description] of [
  [GLANCE_CARD_TAG, "Live Glance Card", "Page title, key values and one place for alerts."],
  [
    ROOMS_CARD_TAG,
    "Live Rooms Card",
    "Equal room tiles: temperature, humidity and a lights button.",
  ],
  [TILES_CARD_TAG, "Live Tiles Card", "Values, switches and settings with thresholds and a lock."],
]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- HA global window.customCards is untyped
  (window as any).customCards.push({
    type,
    name,
    description,
    documentationURL: "https://github.com/MiLeX84/echarts-live-card#aurora-cards",
  });
}
