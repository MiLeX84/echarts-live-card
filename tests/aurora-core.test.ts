import { describe, expect, it } from "vitest";
import {
  ageLabel,
  flowColumns,
  flowLayout,
  matchThreshold,
  readValue,
  sparkPath,
} from "../src/card/aurora-core";
import type { HassEntity } from "../src/ha-types";

const now = Date.parse("2026-12-22T10:45:00Z");
const st = (state: string, attributes: Record<string, unknown> = {}): HassEntity => ({
  entity_id: "sensor.x",
  state,
  attributes,
  last_changed: "2026-12-22T10:36:00Z",
  last_updated: "2026-12-22T10:36:00Z",
});
const read = (e: HassEntity, cfg = {}) =>
  readValue({ "sensor.x": e }, { entity: "sensor.x", ...cfg }, now);

describe("readValue", () => {
  it("shows MWh as kWh", () => {
    const r = read(st("1.75367", { unit_of_measurement: "MWh" }));
    expect([r.text, r.unit]).toEqual(["1,754", "kWh"]);
  });
  it("marks old data from the capture time, not from the last restart", () => {
    const e = st("37", { unit_of_measurement: "%", data_captured_at: "2026-12-20T15:28:26Z" });
    expect(read(e, { stale_after: 24, stale_attribute: "data_captured_at" }).stale).toBe(
      "43 h old",
    );
    expect(read(e, { stale_after: 24 }).stale).toBeUndefined();
  });
  it("handles missing, unavailable and negative zero", () => {
    expect(readValue({}, { entity: "sensor.y" }).available).toBe(false);
    expect(read(st("unavailable")).text).toBe("–");
    expect(read(st("-0.004", { unit_of_measurement: "kW" })).text).toBe("0.0");
  });
  it("puts the euro sign in front", () => {
    expect(read(st("2.5836", { unit_of_measurement: "EUR" }), { precision: 2 }).text).toBe("€2.58");
    expect(read(st("-2.4", { unit_of_measurement: "€" }), { precision: 2 }).text).toBe("-€2.40");
  });
  it("maps states and applies thresholds", () => {
    const r = read(st("on"), { map: { on: "Leak" }, thresholds: [{ state: "on", tone: "alert" }] });
    expect([r.text, r.tone]).toEqual(["Leak", "alert"]);
  });
});

describe("matchThreshold", () => {
  it("combines above and below, first hit wins, numbers only", () => {
    const list = [
      { above: 80, tone: "alert" as const },
      { above: 60, below: 81, tone: "warn" as const },
    ];
    expect(matchThreshold("70", 70, list)?.tone).toBe("warn");
    expect(matchThreshold("90", 90, list)?.tone).toBe("alert");
    expect(matchThreshold("x", undefined, list)).toBeUndefined();
  });
});

describe("flow layout", () => {
  it("counts columns", () => {
    expect(flowColumns(410, 340, 20, 4)).toBe(1);
    expect(flowColumns(950, 340, 28, 4)).toBe(2);
    expect(flowColumns(2600, 340, 28, 4)).toBe(4);
  });
  it("puts the next section under the shortest column", () => {
    const items = [100, 500, 300].map((height) => ({ height, span: 1 }));
    const { boxes, height } = flowLayout(items, 820, 2, 20);
    expect(boxes[2]).toMatchObject({ x: 0, y: 120 });
    expect(height).toBe(500);
  });
  it("supports full-width sections and skips hidden ones", () => {
    const items = [
      { height: 80, span: 9 },
      { height: 0, span: 1 },
      { height: 50, span: 1 },
    ];
    const { boxes } = flowLayout(items, 820, 2, 20);
    expect(boxes[0].width).toBe(820);
    expect(boxes[2]).toMatchObject({ x: 0, y: 100 });
  });
});

it("labels age and draws sparklines", () => {
  expect(ageLabel(20 * 60_000)).toBe("20 min old");
  expect(ageLabel(68 * 3_600_000)).toBe("3 days old");
  expect(sparkPath([1], 100, 28)).toBe("");
  expect(sparkPath([1, 2], 100, 28)).toMatch(/^M0.0 .*L100.0 /);
});
