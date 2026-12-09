import { describe, it, expect, vi } from "vitest";
import { fetchStatistics, statisticsCacheKey, validUnits } from "../src/statistics/fetch";
import type { HomeAssistant } from "../src/ha-types";
import type { StatisticsGenerator } from "../src/types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeHass(callWS: HomeAssistant["callWS"]): HomeAssistant {
  return {
    states: {
      "sensor.solar_month": {
        entity_id: "sensor.solar_month",
        state: "133",
        attributes: { friendly_name: "Solar month" },
        last_changed: "",
        last_updated: "",
      },
    },
    themes: { darkMode: false },
    callWS,
  };
}

const baseSpec: StatisticsGenerator["$statistics"] = {
  entities: ["sensor.solar_month"],
  period: "month",
  stat_type: "change",
};

async function callWith(spec: StatisticsGenerator["$statistics"]) {
  const callWS = vi.fn().mockResolvedValue({ "sensor.solar_month": [] });
  await fetchStatistics({
    hass: makeHass(callWS as HomeAssistant["callWS"]),
    spec,
    watchedEntities: new Set(),
    cache: new Map(),
    nowMs: Date.now(),
  });
  return callWS.mock.calls[0][0] as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// validUnits
// ---------------------------------------------------------------------------
describe("validUnits", () => {
  it("keeps string pairs", () => {
    expect(validUnits({ energy: "kWh", power: "W" })).toEqual({ energy: "kWh", power: "W" });
  });

  it("drops non-string and empty values", () => {
    expect(validUnits({ energy: "kWh", power: 5, volume: "" })).toEqual({ energy: "kWh" });
  });

  it("returns undefined for empty, array or non-object input", () => {
    expect(validUnits(undefined)).toBeUndefined();
    expect(validUnits({})).toBeUndefined();
    expect(validUnits(["kWh"])).toBeUndefined();
    expect(validUnits("kWh")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// fetchStatistics — units pass-through
// ---------------------------------------------------------------------------
describe("fetchStatistics — units", () => {
  it("passes units to recorder/statistics_during_period", async () => {
    const msg = await callWith({ ...baseSpec, units: { energy: "kWh" } });
    expect(msg.units).toEqual({ energy: "kWh" });
  });

  it("omits units when not configured", async () => {
    const msg = await callWith(baseSpec);
    expect("units" in msg).toBe(false);
  });

  it("includes units in the cache key", () => {
    const a = statisticsCacheKey(baseSpec, "s", "e");
    const b = statisticsCacheKey({ ...baseSpec, units: { energy: "kWh" } }, "s", "e");
    const c = statisticsCacheKey({ ...baseSpec, units: { energy: "MWh" } }, "s", "e");
    expect(a).not.toBe(b);
    expect(b).not.toBe(c);
  });
});
