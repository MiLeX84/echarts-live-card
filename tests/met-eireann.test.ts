import { describe, it, expect } from "vitest";
import {
  activeWarnings,
  conditionIcon,
  htmlToText,
  levelInRange,
  normalizeLevel,
  parseWarnings,
  tempColor,
  validateMetConfig,
  warningsUrl,
} from "../src/card/met-eireann";

// ---------------------------------------------------------------------------
// Fixtures (shape of https://www.met.ie/Open_Data/json/warning_EI04.json)
// ---------------------------------------------------------------------------

const FEED = [
  {
    id: 4,
    capId: "2.49.0.1.372.0.261219085823.1edb197c",
    type: "Wind",
    severity: "Moderate",
    certainty: "Observed",
    level: "yellow",
    issued: "2026-12-19T08:58:22.930423+00:00",
    onset: "2026-12-19T21:00:00+00:00",
    expiry: "2026-12-20T09:00:00+00:00",
    headline: "Status Yellow - Wind warning for Cork, Waterford",
    description:
      "<p>Strong and gusty northwesterly winds.</p><p>Be aware of potential impacts:</p><ul><li>Debris, loose objects displaced</li><li>Difficult driving &amp; cycling</li></ul>",
    status: "Warning",
    regions: ["EI04"],
  },
  {
    id: 5,
    type: "Rain",
    severity: "Severe",
    level: "Orange",
    onset: "2026-12-21T12:00:00+00:00",
    expiry: "2026-12-22T06:00:00+00:00",
    headline: "Status Orange - Rain warning for Cork",
    description: "",
    regions: ["EI04"],
  },
];

const t = (iso: string) => Date.parse(iso);

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

describe("validateMetConfig", () => {
  it("requires a weather entity", () => {
    expect(() => validateMetConfig({ type: "x" })).toThrow(/weather entity/);
    expect(() => validateMetConfig({ type: "x", entity: "sensor.a" })).toThrow(/weather entity/);
  });

  it("rejects odd region codes and non-https urls", () => {
    expect(() =>
      validateMetConfig({ type: "x", entity: "weather.a", region: "EI/../x" }),
    ).toThrow();
    expect(() =>
      validateMetConfig({ type: "x", entity: "weather.a", warnings_url: "http://a" }),
    ).toThrow(/https/);
  });

  it("builds the feed url from the region", () => {
    expect(warningsUrl({ type: "x", entity: "weather.a", region: "ei04" })).toBe(
      "https://www.met.ie/Open_Data/json/warning_EI04.json",
    );
  });

  it("does not fetch when a warnings entity is set", () => {
    expect(
      warningsUrl({ type: "x", entity: "weather.a", region: "EI04", warnings_entity: "sensor.w" }),
    ).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Feed parsing
// ---------------------------------------------------------------------------

describe("parseWarnings", () => {
  it("parses the feed list", () => {
    const out = parseWarnings(FEED);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: "4", level: "yellow", type: "Wind", regions: ["EI04"] });
    expect(out[1].level).toBe("orange");
  });

  it("accepts a JSON string and an object wrapper", () => {
    expect(parseWarnings(JSON.stringify(FEED))).toHaveLength(2);
    expect(parseWarnings({ warnings: FEED })).toHaveLength(2);
  });

  it("drops items without valid times and junk input", () => {
    expect(parseWarnings([{ id: 1, onset: "nope", expiry: "2026-01-01" }])).toHaveLength(0);
    expect(parseWarnings("not json")).toEqual([]);
    expect(parseWarnings(null)).toEqual([]);
  });

  it("falls back to severity for the level", () => {
    expect(normalizeLevel(undefined, "Extreme")).toBe("red");
    expect(normalizeLevel("", "Moderate")).toBe("yellow");
    expect(normalizeLevel(undefined, undefined)).toBe("unknown");
  });
});

// ---------------------------------------------------------------------------
// Active warnings and time ranges
// ---------------------------------------------------------------------------

describe("activeWarnings / levelInRange", () => {
  const ws = parseWarnings(FEED);
  const now = t("2026-12-20T01:00:00Z");

  it("keeps current and upcoming, sorted by onset", () => {
    expect(activeWarnings(ws, now).map((w) => w.id)).toEqual(["4", "5"]);
  });

  it("can hide upcoming warnings", () => {
    expect(activeWarnings(ws, now, false).map((w) => w.id)).toEqual(["4"]);
  });

  it("drops expired warnings", () => {
    expect(activeWarnings(ws, t("2026-12-20T10:00:00Z")).map((w) => w.id)).toEqual(["5"]);
  });

  it("returns the highest overlapping level", () => {
    expect(levelInRange(ws, t("2026-12-20T08:00:00Z"), t("2026-12-20T09:00:00Z"))).toBe("yellow");
    expect(levelInRange(ws, t("2026-12-20T09:00:00Z"), t("2026-12-20T10:00:00Z"))).toBeUndefined();
    expect(levelInRange(ws, t("2026-12-19T00:00:00Z"), t("2026-12-23T00:00:00Z"))).toBe("orange");
  });
});

// ---------------------------------------------------------------------------
// Display helpers
// ---------------------------------------------------------------------------

describe("display helpers", () => {
  it("turns the description HTML into plain lines", () => {
    expect(htmlToText(FEED[0].description)).toBe(
      "Strong and gusty northwesterly winds.\nBe aware of potential impacts:\n• Debris, loose objects displaced\n• Difficult driving & cycling",
    );
    expect(htmlToText("<p>&bull; Large coastal waves</p><script>x</script>")).toBe(
      "• Large coastal waves\nx",
    );
  });

  it("maps conditions to icons, with night variants", () => {
    expect(conditionIcon("rainy")).toBe("mdi:weather-rainy");
    expect(conditionIcon("sunny", true)).toBe("mdi:weather-night");
    expect(conditionIcon("partlycloudy", true)).toBe("mdi:weather-night-partly-cloudy");
    expect(conditionIcon("whatever")).toBe("mdi:weather-cloudy-alert");
  });

  it("colours temperatures on a gradient", () => {
    expect(tempColor(undefined)).toBe("transparent");
    expect(tempColor(-20)).toBe("rgb(70,110,200)");
    expect(tempColor(5)).toBe("rgb(120,160,90)");
    expect(tempColor(40)).toBe("rgb(210,50,40)");
  });
});
