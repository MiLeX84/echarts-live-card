import { describe, it, expect } from "vitest";
import {
  buildWindyEmbedUrl,
  buildWindyOpenUrl,
  resolveLocation,
  validateWindyConfig,
  windyHeightPx,
} from "../src/card/windy-url";
import type { HomeAssistant } from "../src/ha-types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function hassWith(states: Record<string, Record<string, unknown>>): HomeAssistant {
  const out: HomeAssistant["states"] = {};
  for (const [id, attributes] of Object.entries(states)) {
    out[id] = { entity_id: id, state: "0", attributes, last_changed: "", last_updated: "" };
  }
  return { states: out, themes: {} };
}

// ---------------------------------------------------------------------------
// validateWindyConfig
// ---------------------------------------------------------------------------

describe("validateWindyConfig", () => {
  it("accepts a minimal config", () => {
    expect(validateWindyConfig({ type: "custom:windy-live-card" }).type).toBe(
      "custom:windy-live-card",
    );
  });

  it("rejects latitude without longitude", () => {
    expect(() => validateWindyConfig({ type: "x", latitude: 51 })).toThrow(/both/);
  });

  it("rejects non-numeric coordinates", () => {
    expect(() => validateWindyConfig({ type: "x", latitude: "a", longitude: 1 })).toThrow(
      /numbers/,
    );
  });

  it("rejects zoom out of range", () => {
    expect(() => validateWindyConfig({ type: "x", zoom: 30 })).toThrow(/zoom/);
  });
});

// ---------------------------------------------------------------------------
// resolveLocation
// ---------------------------------------------------------------------------

describe("resolveLocation", () => {
  const hass = hassWith({
    "zone.home": { latitude: 48.8584, longitude: 2.2945 },
    "person.demo": { latitude: 53.35, longitude: -6.26 },
  });

  it("prefers explicit coordinates", () => {
    expect(resolveLocation({ type: "x", latitude: 1, longitude: 2 }, hass)).toEqual({
      lat: 1,
      lon: 2,
    });
  });

  it("defaults to zone.home", () => {
    expect(resolveLocation({ type: "x" }, hass)).toEqual({ lat: 48.8584, lon: 2.2945 });
  });

  it("uses the location entity", () => {
    expect(resolveLocation({ type: "x", location: "person.demo" }, hass)).toEqual({
      lat: 53.35,
      lon: -6.26,
    });
  });

  it("returns undefined when nothing has coordinates", () => {
    expect(resolveLocation({ type: "x", location: "zone.nowhere" }, hass)).toBeUndefined();
    expect(resolveLocation({ type: "x" }, undefined)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// URLs and size
// ---------------------------------------------------------------------------

describe("buildWindyEmbedUrl", () => {
  it("sends about 1 km precision unless told otherwise", () => {
    const at = { lat: 12.345678, lon: -7.654321 };
    const lat = (location_precision?: number) =>
      new URL(buildWindyEmbedUrl({ type: "x", location_precision }, at)).searchParams.get("lat");
    expect([lat(), lat(4), lat(0), lat(9)]).toEqual(["12.35", "12.3457", "12", "12.3457"]);
  });

  it("builds the embed URL with defaults", () => {
    const url = new URL(buildWindyEmbedUrl({ type: "x" }, { lat: 48.85841, lon: 2.29451 }));
    expect(url.origin + url.pathname).toBe("https://embed.windy.com/embed.html");
    const p = url.searchParams;
    expect(p.get("lat")).toBe("48.86");
    expect(p.get("lon")).toBe("2.29");
    expect(p.get("detailLat")).toBe("48.86");
    expect(p.get("zoom")).toBe("7");
    expect(p.get("overlay")).toBe("wind");
    expect(p.get("product")).toBe("ecmwf");
    expect(p.get("marker")).toBe("true");
  });

  it("encodes units and honours options", () => {
    const url = new URL(
      buildWindyEmbedUrl(
        {
          type: "x",
          zoom: 5,
          overlay: "rain",
          metric_wind: "km/h",
          metric_temp: "°C",
          marker: false,
        },
        { lat: 1, lon: 2 },
      ),
    );
    const p = url.searchParams;
    expect(p.get("zoom")).toBe("5");
    expect(p.get("overlay")).toBe("rain");
    expect(p.get("metricWind")).toBe("km/h");
    expect(p.get("metricTemp")).toBe("°C");
    expect(p.get("marker")).toBe("");
  });
});

describe("buildWindyOpenUrl", () => {
  it("links to windy.com at the same view", () => {
    expect(buildWindyOpenUrl({ type: "x", zoom: 6 }, { lat: 48.86, lon: 2.29 })).toBe(
      "https://www.windy.com/?wind,48.86,2.29,6",
    );
  });
});

describe("windyHeightPx", () => {
  it("defaults to 450 and parses strings", () => {
    expect(windyHeightPx({ type: "x" })).toBe(450);
    expect(windyHeightPx({ type: "x", height: "600px" })).toBe(600);
    expect(windyHeightPx({ type: "x", height: -1 })).toBe(450);
  });
});
