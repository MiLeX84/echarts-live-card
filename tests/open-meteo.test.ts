import { describe, it, expect } from "vitest";
import { mergeDayHours, openMeteoUrl, parseOpenMeteo, wmoCondition } from "../src/card/open-meteo";

const HOUR = 3_600_000;
const start = Date.parse("2026-12-22T00:00:00Z");
const hours = (from: number, count: number, temperature: number) =>
  Array.from({ length: count }, (_v, i) => ({
    datetime: new Date(start + (from + i) * HOUR).toISOString(),
    temperature,
  }));

describe("openMeteoUrl", () => {
  it("rounds the location and follows the entity's units", () => {
    const url = new URL(openMeteoUrl(12.345678, -7.654321, 40, { temperature: "°F", wind: "m/s" }));
    expect(url.searchParams.get("latitude")).toBe("12.35");
    expect(url.searchParams.get("longitude")).toBe("-7.65");
    expect(url.searchParams.get("forecast_days")).toBe("16");
    expect(url.searchParams.get("temperature_unit")).toBe("fahrenheit");
    expect(url.searchParams.get("wind_speed_unit")).toBe("ms");
  });

  it("keeps the metric defaults", () => {
    const url = new URL(openMeteoUrl(1, 2, 9, { temperature: "°C", wind: "km/h", rain: "mm" }));
    expect(url.searchParams.has("temperature_unit")).toBe(false);
    expect(url.searchParams.has("wind_speed_unit")).toBe(false);
    expect(url.searchParams.has("precipitation_unit")).toBe(false);
  });
});

describe("parseOpenMeteo", () => {
  it("takes rain and gusts from the following stamp (preceding-hour values)", () => {
    const items = parseOpenMeteo({
      hourly: {
        time: [start / 1000, start / 1000 + 3600],
        temperature_2m: [5, 6],
        precipitation: [9, 0.4],
        weather_code: [0, 61],
        wind_speed_10m: [10, 11],
        wind_direction_10m: [270, 280],
        wind_gusts_10m: [99, 30],
        is_day: [0, 1],
      },
    });
    expect(items[0]).toMatchObject({
      datetime: "2026-12-22T00:00:00.000Z",
      condition: "sunny",
      precipitation: 0.4,
      wind_gust_speed: 30,
      is_daytime: false,
    });
    expect(items[1].precipitation).toBeUndefined();
    expect(items[1].condition).toBe("rainy");
  });

  it("throws on an unexpected body", () => {
    expect(() => parseOpenMeteo({ error: true })).toThrow();
    expect(() => parseOpenMeteo(null)).toThrow();
  });

  it("maps weather codes", () => {
    expect(wmoCondition(3)).toBe("cloudy");
    expect(wmoCondition(48)).toBe("fog");
    expect(wmoCondition(67)).toBe("snowy-rainy");
    expect(wmoCondition(82)).toBe("pouring");
    expect(wmoCondition(86)).toBe("snowy");
    expect(wmoCondition(95)).toBe("lightning-rainy");
    expect(wmoCondition(undefined)).toBeUndefined();
  });
});

describe("mergeDayHours", () => {
  it("prefers the entity and fills the rest", () => {
    const r = mergeDayHours(hours(-5, 16, 1), hours(0, 48, 2), start, start + 24 * HOUR, start);
    expect(r.items.map((h) => h.temperature)).toEqual([...Array(11).fill(1), ...Array(13).fill(2)]);
    expect(r.extraCount).toBe(13);
    expect(r.missing).toBe(0);
  });

  it("skips hours that are over and counts gaps", () => {
    const now = start + 20.5 * HOUR;
    const r = mergeDayHours(hours(20, 2, 1), [], start, start + 24 * HOUR, now);
    expect(r.items).toHaveLength(2);
    expect(r.missing).toBe(2);
  });

  it("does not fill the running hour when the entity starts at the next one", () => {
    const now = start + 10.7 * HOUR;
    const r = mergeDayHours(hours(11, 13, 1), hours(0, 24, 2), start, start + 24 * HOUR, now);
    expect(r.items).toHaveLength(13);
    expect(r.extraCount).toBe(0);
    expect(r.missing).toBe(0);
  });
});
