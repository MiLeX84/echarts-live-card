import { describe, it, expect } from "vitest";
import {
  LAST_OPTION_KEY_PREFIX,
  hashString,
  lastOptionStorageKey,
  loadLastOption,
  saveLastOption,
  type StorageLike,
} from "../src/card/last-option-cache";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

// ---------------------------------------------------------------------------
// hashString / lastOptionStorageKey
// ---------------------------------------------------------------------------
describe("lastOptionStorageKey", () => {
  it("is stable for the same option", () => {
    const option = { series: [{ type: "line", data: { $history: { entities: ["sensor.a"] } } }] };
    expect(lastOptionStorageKey(option)).toBe(lastOptionStorageKey(structuredClone(option)));
  });

  it("changes when the configured option changes", () => {
    const a = lastOptionStorageKey({ series: [{ type: "line" }] });
    const b = lastOptionStorageKey({ series: [{ type: "bar" }] });
    expect(a).not.toBe(b);
  });

  it("uses the prefix and length:hash format", () => {
    const option = { a: 1 };
    const text = JSON.stringify(option);
    expect(lastOptionStorageKey(option)).toBe(
      `${LAST_OPTION_KEY_PREFIX}${text.length}:${hashString(text)}`,
    );
  });

  it("prefers an explicit cache key (trimmed)", () => {
    expect(lastOptionStorageKey({ a: 1 }, "  energy-today ")).toBe(
      `${LAST_OPTION_KEY_PREFIX}k:energy-today`,
    );
  });

  it("ignores a blank cache key", () => {
    expect(lastOptionStorageKey({ a: 1 }, "   ")).toBe(lastOptionStorageKey({ a: 1 }));
  });

  it("returns undefined for an unserialisable option", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(lastOptionStorageKey(circular)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// saveLastOption / loadLastOption
// ---------------------------------------------------------------------------
describe("saveLastOption / loadLastOption", () => {
  it("round-trips an option", () => {
    const storage = makeStorage();
    const option = { backgroundColor: "transparent", series: [{ type: "line", data: [[1, 2]] }] };
    expect(saveLastOption(storage, "k", option)).toBe(true);
    expect(loadLastOption(storage, "k")).toEqual(option);
  });

  it("skips options at or over the size cap", () => {
    const storage = makeStorage();
    const option = { text: "x".repeat(100) };
    const size = JSON.stringify(option).length;
    expect(saveLastOption(storage, "k", option, size)).toBe(false);
    expect(storage.data.size).toBe(0);
    expect(saveLastOption(storage, "k", option, size + 1)).toBe(true);
  });

  it("returns false when storage throws (quota exceeded)", () => {
    const storage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(saveLastOption(storage, "k", { a: 1 })).toBe(false);
  });

  it("returns false without storage or key", () => {
    expect(saveLastOption(undefined, "k", { a: 1 })).toBe(false);
    expect(saveLastOption(makeStorage(), undefined, { a: 1 })).toBe(false);
  });

  it("ignores missing, corrupt or non-object entries", () => {
    const storage = makeStorage();
    expect(loadLastOption(storage, "missing")).toBeUndefined();
    storage.data.set("bad", "{not json");
    expect(loadLastOption(storage, "bad")).toBeUndefined();
    storage.data.set("arr", "[1,2,3]");
    expect(loadLastOption(storage, "arr")).toBeUndefined();
    storage.data.set("num", "42");
    expect(loadLastOption(storage, "num")).toBeUndefined();
  });

  it("returns undefined when getItem throws", () => {
    const storage: StorageLike = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {},
    };
    expect(loadLastOption(storage, "k")).toBeUndefined();
  });
});
