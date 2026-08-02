import { describe, it, expect } from "vitest";
import { deepResolveTokensAsync } from "../src/tokens/resolve";
import { historyCacheKey } from "../src/history/fetch";
import { statisticsCacheKey } from "../src/statistics/fetch";
import type { HomeAssistant } from "../src/ha-types";
import type { HistoryGenerator, StatisticsGenerator } from "../src/types";

function makeHass(states: Record<string, { state: string; attributes?: Record<string, unknown> }>) {
  const full: HomeAssistant["states"] = {};
  for (const [id, s] of Object.entries(states)) {
    full[id] = {
      entity_id: id,
      state: s.state,
      attributes: s.attributes ?? {},
      last_changed: "2026-01-01T00:00:00Z",
      last_updated: "2026-01-01T00:00:00Z",
    };
  }
  return { states: full, themes: {} } as HomeAssistant;
}

const noHistory = async () => [];

async function resolveData(spec: Record<string, unknown>, hass: HomeAssistant) {
  return deepResolveTokensAsync({ $data: spec }, hass, new Set(), noHistory);
}

describe("deepResolveTokensAsync — $data unavailable handling", () => {
  const hass = makeHass({
    "sensor.ok": { state: "10", attributes: { friendly_name: "OK" } },
    "sensor.down": { state: "unavailable", attributes: { friendly_name: "Down" } },
  });

  it("excludes unavailable entities by default", async () => {
    const result = (await resolveData(
      { entities: ["sensor.ok", "sensor.down"], mode: "names" },
      hass,
    )) as string[];
    expect(result).toEqual(["OK"]);
  });

  it("includes unavailable entities when exclude_unavailable is false", async () => {
    const result = (await resolveData(
      { entities: ["sensor.ok", "sensor.down"], mode: "names", exclude_unavailable: false },
      hass,
    )) as string[];
    expect(result).toEqual(["OK", "Down"]);
  });

  it("includes unavailable entities with legacy include_unavailable: true", async () => {
    const result = (await resolveData(
      { entities: ["sensor.ok", "sensor.down"], mode: "names", include_unavailable: true },
      hass,
    )) as string[];
    expect(result).toEqual(["OK", "Down"]);
  });

  it("legacy include_unavailable wins over exclude_unavailable when both set", async () => {
    const result = (await resolveData(
      {
        entities: ["sensor.ok", "sensor.down"],
        mode: "names",
        include_unavailable: false,
        exclude_unavailable: false,
      },
      hass,
    )) as string[];
    expect(result).toEqual(["OK"]);
  });

  it("always skips entities that do not exist at all", async () => {
    const result = (await resolveData(
      { entities: ["sensor.ok", "sensor.missing"], mode: "names", exclude_unavailable: false },
      hass,
    )) as string[];
    expect(result).toEqual(["OK"]);
  });
});

describe("cache keys include everything that shapes the output", () => {
  const baseHistory: HistoryGenerator["$history"] = { entities: ["sensor.a"] };

  it("historyCacheKey differs when default differs", () => {
    const a = historyCacheKey(baseHistory, 0, 1000);
    const b = historyCacheKey({ ...baseHistory, default: 0 }, 0, 1000);
    expect(a).not.toBe(b);
  });

  it("historyCacheKey differs when name_from differs", () => {
    const a = historyCacheKey(baseHistory, 0, 1000);
    const b = historyCacheKey({ ...baseHistory, name_from: "entity_id" }, 0, 1000);
    expect(a).not.toBe(b);
  });

  it("historyCacheKey differs when show_symbol differs", () => {
    const a = historyCacheKey(baseHistory, 0, 1000);
    const b = historyCacheKey({ ...baseHistory, show_symbol: true }, 0, 1000);
    expect(a).not.toBe(b);
  });

  it("statisticsCacheKey differs when name_from differs", () => {
    const spec: StatisticsGenerator["$statistics"] = { entities: ["sensor.a"] };
    const a = statisticsCacheKey(spec, "2026-01-01", "2026-01-02");
    const b = statisticsCacheKey({ ...spec, name_from: "entity_id" }, "2026-01-01", "2026-01-02");
    expect(a).not.toBe(b);
  });
});

describe("deepResolveTokensAsync — parallel child resolution", () => {
  it("resolves multiple async tokens concurrently", async () => {
    let inFlight = 0;
    let maxInFlight = 0;

    const slowFetch = async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight--;
      return [];
    };

    await deepResolveTokensAsync(
      {
        a: { $history: { entities: ["sensor.a"] } },
        b: { $history: { entities: ["sensor.b"] } },
        c: [{ $history: { entities: ["sensor.c"] } }, { $history: { entities: ["sensor.d"] } }],
      },
      makeHass({}),
      new Set(),
      slowFetch,
    );

    expect(maxInFlight).toBeGreaterThan(1);
  });
});
