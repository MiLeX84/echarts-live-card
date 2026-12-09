import { describe, it, expect } from "vitest";
import {
  cacheLimitChars,
  normalizeTouchEmphasis,
  withEmphasisDisabled,
} from "../src/card/interaction";
import { downsample, roundPoints } from "../src/history/downsample";

// ---------------------------------------------------------------------------
// normalizeTouchEmphasis
// ---------------------------------------------------------------------------
describe("normalizeTouchEmphasis", () => {
  it("accepts hold and off", () => {
    expect(normalizeTouchEmphasis("hold")).toBe("hold");
    expect(normalizeTouchEmphasis("off")).toBe("off");
  });

  it("falls back to default", () => {
    expect(normalizeTouchEmphasis(undefined)).toBe("default");
    expect(normalizeTouchEmphasis("HOLD")).toBe("default");
    expect(normalizeTouchEmphasis(1)).toBe("default");
  });
});

// ---------------------------------------------------------------------------
// withEmphasisDisabled
// ---------------------------------------------------------------------------
describe("withEmphasisDisabled", () => {
  it("disables emphasis on every series in an array", () => {
    const out = withEmphasisDisabled({ series: [{ type: "line" }, { type: "bar" }] });
    expect(out.series).toEqual([
      { type: "line", emphasis: { disabled: true } },
      { type: "bar", emphasis: { disabled: true } },
    ]);
  });

  it("keeps existing emphasis settings", () => {
    const out = withEmphasisDisabled({
      series: { type: "sankey", emphasis: { focus: "adjacency" } },
    });
    expect(out.series).toEqual({
      type: "sankey",
      emphasis: { focus: "adjacency", disabled: true },
    });
  });

  it("does not mutate the input", () => {
    const input = { series: [{ type: "line" }] };
    withEmphasisDisabled(input);
    expect(input).toEqual({ series: [{ type: "line" }] });
  });

  it("returns options without series unchanged", () => {
    const input = { title: { text: "x" } };
    expect(withEmphasisDisabled(input)).toBe(input);
  });
});

// ---------------------------------------------------------------------------
// cacheLimitChars
// ---------------------------------------------------------------------------
describe("cacheLimitChars", () => {
  it("converts kB to characters", () => {
    expect(cacheLimitChars(100)).toBe(102_400);
  });

  it("defaults to 400 kB for invalid values", () => {
    expect(cacheLimitChars(undefined)).toBe(409_600);
    expect(cacheLimitChars(0)).toBe(409_600);
    expect(cacheLimitChars(-5)).toBe(409_600);
    expect(cacheLimitChars("big")).toBe(409_600);
  });

  it("caps at 4096 kB", () => {
    expect(cacheLimitChars(1_000_000)).toBe(4096 * 1024);
  });
});

// ---------------------------------------------------------------------------
// roundPoints (sample.round)
// ---------------------------------------------------------------------------
describe("roundPoints", () => {
  it("rounds values after averaging", () => {
    const pts: Array<[number, unknown]> = [
      [0, 1],
      [1, 1],
      [2, 2],
      [3, 1],
      [4, 2],
      [5, 2],
    ];
    const averaged = downsample(pts, 2, "mean");
    expect(averaged.some(([, v]) => String(v).length > 6)).toBe(true);
    expect(roundPoints(averaged, 1).map(([, v]) => v)).toEqual(
      averaged.map(([, v]) => Math.round(Number(v) * 10) / 10),
    );
  });

  it("supports 0 decimals", () => {
    expect(roundPoints([[0, 2.6]], 0)).toEqual([[0, 3]]);
  });

  it("leaves non-numeric values alone", () => {
    expect(roundPoints([[0, "on"]], 1)).toEqual([[0, "on"]]);
  });

  it("ignores invalid decimals", () => {
    const pts: Array<[number, unknown]> = [[0, 1.23456]];
    expect(roundPoints(pts, undefined)).toBe(pts);
    expect(roundPoints(pts, 1.5)).toBe(pts);
    expect(roundPoints(pts, -1)).toBe(pts);
    expect(roundPoints(pts, 11)).toBe(pts);
  });
});
