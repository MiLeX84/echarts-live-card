import { describe, it, expect } from "vitest";
import {
  activeWarnings,
  endOfDay,
  gustColor,
  htmlToText,
  levelInRange,
  normalizeLevel,
  parseWarnings,
  rainAlpha,
  startOfDay,
  tempColor,
  toCelsius,
  toKmh,
  todayFromHourly,
  validateMetConfig,
  warningsFromFeed,
  warningsInRange,
  warningsUrl,
  windColor,
} from "../src/card/met-eireann";

// ---------------------------------------------------------------------------
// Fixtures (shape of https://www.met.ie/Open_Data/json/warning_EI07.json)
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
    headline: "Status Yellow - Wind warning for Dublin, Wicklow",
    description:
      "<p>Strong and gusty northwesterly winds.</p><p>Be aware of potential impacts:</p><ul><li>Debris, loose objects displaced</li><li>Difficult driving &amp; cycling</li></ul>",
    status: "Warning",
    regions: ["EI07"],
  },
  {
    id: 5,
    type: "Rain",
    severity: "Severe",
    level: "Orange",
    onset: "2026-12-21T12:00:00+00:00",
    expiry: "2026-12-22T06:00:00+00:00",
    headline: "Status Orange - Rain warning for Dublin",
    description: "",
    regions: ["EI07"],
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
    expect(warningsUrl({ type: "x", entity: "weather.a", region: "ei07" })).toBe(
      "https://www.met.ie/Open_Data/json/warning_EI07.json",
    );
  });

  it("does not fetch when a warnings entity is set", () => {
    expect(
      warningsUrl({ type: "x", entity: "weather.a", region: "EI07", warnings_entity: "sensor.w" }),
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
    expect(out[0]).toMatchObject({ id: "4", level: "yellow", type: "Wind", regions: ["EI07"] });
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

  it("colours temperatures on a gradient", () => {
    expect(tempColor(undefined)).toBe("transparent");
    expect(tempColor(-20)).toBe("rgb(74,84,214)");
    expect(tempColor(5)).toBe("rgb(0,165,178)");
    expect(tempColor(40)).toBe("rgb(220,42,42)");
    expect(tempColor(5, 0.4)).toBe("rgba(0,165,178,0.4)");
    expect(toCelsius(50, "°F")).toBe(10);
    expect(toCelsius(10, "°C")).toBe(10);
  });

  it("shades rain by amount and wind by speed", () => {
    expect(rainAlpha(0)).toBe(0);
    expect(rainAlpha(undefined)).toBe(0);
    expect(rainAlpha(0.1)).toBeLessThan(rainAlpha(1));
    expect(rainAlpha(20)).toBe(0.9);
    expect(windColor(undefined)).toBeUndefined();
    expect(windColor(5)).not.toBe(windColor(25));
    expect(windColor(60)).toBe("#ff4d4d");
  });

  it("ends a day at the next local midnight", () => {
    const start = startOfDay(Date.parse("2026-12-21T10:00:00Z"));
    expect(startOfDay(endOfDay(start))).toBe(endOfDay(start));
    expect(endOfDay(start)).toBeGreaterThan(start);
  });
});

// ---------------------------------------------------------------------------
// Multiple warnings, gusts, today tile
// ---------------------------------------------------------------------------

describe("warningsInRange", () => {
  const ws = parseWarnings([
    ...FEED,
    {
      id: 6,
      type: "Wind",
      level: "Red",
      onset: "2026-12-21T18:00:00+00:00",
      expiry: "2026-12-21T23:00:00+00:00",
      headline: "Status Red - Wind",
    },
  ]);

  it("lists every overlapping warning, highest level first", () => {
    const day = warningsInRange(ws, t("2026-12-21T00:00:00Z"), t("2026-12-22T00:00:00Z"));
    expect(day.map((w) => w.level)).toEqual(["red", "orange"]);
  });

  it("is empty when nothing overlaps", () => {
    expect(warningsInRange(ws, t("2026-12-25T00:00:00Z"), t("2026-12-26T00:00:00Z"))).toEqual([]);
  });
});

describe("gust colours", () => {
  it("converts units to km/h", () => {
    expect(toKmh(10, "m/s")).toBe(36);
    expect(toKmh(10, "km/h")).toBe(10);
    expect(Math.round(toKmh(10, "mph"))).toBe(16);
    expect(Math.round(toKmh(10, "kn"))).toBe(19);
  });

  it("follows the bands, warning levels at 90/110/130", () => {
    expect(gustColor(19)).toBeUndefined();
    expect(gustColor(20)).toBe("#4dbfb2");
    expect(gustColor(36)).toBe("#7ccb74");
    expect(gustColor(50)).toBe("#c3dc4b");
    expect(gustColor(76)).toBe("#ffd54f");
    expect(gustColor(90)).toBe("#ffb300");
    expect(gustColor(115)).toBe("#ff6d00");
    expect(gustColor(140)).toBe("#e0001b");
    expect(gustColor(undefined)).toBeUndefined();
  });
});

describe("todayFromHourly", () => {
  const now = t("2026-12-20T01:30:00Z");
  const hourly = [
    { datetime: "2026-12-20T01:00:00Z", condition: "rainy", temperature: 7, precipitation: 0.4 },
    { datetime: "2026-12-20T02:00:00Z", condition: "cloudy", temperature: 9, precipitation: 0 },
    { datetime: "2026-12-20T03:00:00Z", condition: "cloudy", temperature: 5, precipitation: 0.2 },
    { datetime: "2026-12-21T00:00:00Z", condition: "sunny", temperature: 1 },
  ];

  it("builds today from the remaining hours when daily starts tomorrow", () => {
    const daily = [{ datetime: "2026-12-21T12:00:00Z", temperature: 8 }];
    expect(todayFromHourly(hourly, daily, now)).toMatchObject({
      condition: "cloudy",
      temperature: 9,
      templow: 5,
      precipitation: 0.6,
    });
  });

  it("does nothing when daily already has today", () => {
    const daily = [{ datetime: "2026-12-20T12:00:00Z", temperature: 8 }];
    expect(todayFromHourly(hourly, daily, now)).toBeUndefined();
  });
});

describe("warningsFromFeed", () => {
  it("treats a missing county file (404) as no warnings", () => {
    expect(warningsFromFeed(404, "<html>Not found</html>")).toEqual([]);
  });

  it("treats an empty body or empty list as no warnings", () => {
    expect(warningsFromFeed(200, "")).toEqual([]);
    expect(warningsFromFeed(200, "[]")).toEqual([]);
  });

  it("parses a normal feed", () => {
    expect(warningsFromFeed(200, JSON.stringify(FEED))).toHaveLength(2);
  });

  it("still reports real failures", () => {
    expect(() => warningsFromFeed(500, "")).toThrow("HTTP 500");
    expect(() => warningsFromFeed(200, "<html>")).toThrow("unreadable feed");
  });
});
