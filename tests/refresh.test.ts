import { describe, it, expect } from "vitest";
import { minHistoryCacheSecondsInOptionTree } from "../src/history/cache-ttl";
import { collectLiveEntities } from "../src/card/watched";
import { histTimestampMs } from "../src/history/decode";
import { fetchHistory } from "../src/history/fetch";
import { LruMap } from "../src/history/lru-map";
import type { HistoryGenerator } from "../src/types";

const history = (cache_seconds?: number) => ({
  $history: { entities: ["sensor.a"], cache_seconds },
});
const statistics = (cache_seconds?: number) => ({
  $statistics: { entities: ["sensor.b"], cache_seconds },
});

describe("minHistoryCacheSecondsInOptionTree", () => {
  it("counts the default of a token without cache_seconds", () => {
    expect(minHistoryCacheSecondsInOptionTree([history(), statistics(600)])).toBe(30);
    expect(minHistoryCacheSecondsInOptionTree([history(900), statistics()])).toBe(300);
  });
});

describe("collectLiveEntities", () => {
  it("lists $entity and $data entities, not fetched ones", () => {
    const option = {
      title: { text: { $entity: "sensor.now" } },
      series: [
        { data: history() },
        { data: { $data: { entities: ["sensor.x", { id: "sensor.y", name: "Y" }] } } },
      ],
    };
    expect([...collectLiveEntities(option)]).toEqual(["sensor.now", "sensor.x", "sensor.y"]);
  });
});

describe("attribute history", () => {
  const row = {
    entity_id: "sensor.a",
    state: "on",
    attributes: { level: 4 },
    last_changed: "2026-01-01T00:00:00Z",
    last_updated: "2026-01-01T01:00:00Z",
  };

  it("uses the update time when asked", () => {
    expect(histTimestampMs(row)).toBe(Date.parse(row.last_changed));
    expect(histTimestampMs(row, true)).toBe(Date.parse(row.last_updated));
  });

  it("asks HA for attribute-only changes, and leaves attributes out otherwise", async () => {
    const urls: string[] = [];
    const run = (spec: HistoryGenerator["$history"]) =>
      fetchHistory({
        hass: {
          states: {},
          themes: {},
          callApi: async (_method, path) => {
            urls.push(path);
            return [[row]];
          },
        },
        spec,
        watchedEntities: new Set(),
        cache: new LruMap(5),
        nowMs: Date.parse("2026-01-01T02:00:00Z"),
      });
    expect(await run({ entities: ["sensor.a"], attr: "level", minimal_response: true })).toEqual([
      [Date.parse(row.last_updated), 4],
    ]);
    await run({ entities: ["sensor.a"] });
    expect(urls[0]).toContain("significant_changes_only=0");
    expect(urls[0]).not.toContain("minimal_response");
    expect(urls[1]).toContain("no_attributes=1");
  });
});
