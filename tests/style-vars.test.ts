import { describe, it, expect } from "vitest";
import {
  FRAMELESS_VARIABLES,
  applyCardVariables,
  cardStyleVariables,
  validateStyleCardConfig,
  type StyleTarget,
} from "../src/card/style-vars";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeTarget(): StyleTarget & { props: Map<string, string> } {
  const props = new Map<string, string>();
  return {
    props,
    style: {
      setProperty: (name, value) => {
        props.set(name, value);
      },
      removeProperty: (name) => {
        const old = props.get(name) ?? "";
        props.delete(name);
        return old;
      },
    },
  };
}

// ---------------------------------------------------------------------------
// cardStyleVariables
// ---------------------------------------------------------------------------
describe("cardStyleVariables", () => {
  it("returns nothing by default", () => {
    expect(cardStyleVariables(undefined)).toEqual({});
    expect(cardStyleVariables({})).toEqual({});
  });

  it("frameless clears background, border, shadow and blur", () => {
    const vars = cardStyleVariables({ frameless: true });
    expect(vars).toEqual(FRAMELESS_VARIABLES);
    expect(vars["--ha-card-background"]).toBe("transparent");
    expect(vars["--ha-card-border-width"]).toBe("0px");
    expect(vars["--ha-card-box-shadow"]).toBe("none");
    expect(vars["--ha-card-backdrop-filter"]).toBe("none");
  });

  it("passes variables through and adds a missing --", () => {
    expect(
      cardStyleVariables({
        variables: { "--mush-card-primary-font-size": "18px", "mush-icon-size": 34 },
      }),
    ).toEqual({ "--mush-card-primary-font-size": "18px", "--mush-icon-size": "34" });
  });

  it("variables override frameless", () => {
    const vars = cardStyleVariables({
      frameless: true,
      variables: { "--ha-card-border-width": "1px" },
    });
    expect(vars["--ha-card-border-width"]).toBe("1px");
    expect(vars["--ha-card-box-shadow"]).toBe("none");
  });

  it("drops unsafe names and values", () => {
    expect(
      cardStyleVariables({
        variables: {
          "--ok": "1px",
          "--bad name": "1px",
          "--inject": "red; background: url(x)",
          "--brace": "a { }",
          "--empty": " ",
          "--obj": { a: 1 },
        },
      }),
    ).toEqual({ "--ok": "1px" });
  });

  it("ignores a non-object variables value", () => {
    expect(
      cardStyleVariables({ variables: ["--a"] as unknown as Record<string, unknown> }),
    ).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// applyCardVariables
// ---------------------------------------------------------------------------
describe("applyCardVariables", () => {
  it("sets new variables", () => {
    const el = makeTarget();
    applyCardVariables(el, { "--a": "1", "--b": "2" });
    expect(Object.fromEntries(el.props)).toEqual({ "--a": "1", "--b": "2" });
  });

  it("removes variables that are no longer configured", () => {
    const el = makeTarget();
    const first = applyCardVariables(el, { "--a": "1", "--b": "2" });
    applyCardVariables(el, { "--b": "3" }, first);
    expect(Object.fromEntries(el.props)).toEqual({ "--b": "3" });
  });

  it("returns a copy of what it applied", () => {
    const next = { "--a": "1" };
    const applied = applyCardVariables(makeTarget(), next);
    expect(applied).toEqual(next);
    expect(applied).not.toBe(next);
  });
});

// ---------------------------------------------------------------------------
// validateStyleCardConfig
// ---------------------------------------------------------------------------
describe("validateStyleCardConfig", () => {
  it("accepts a wrapped card", () => {
    const cfg = { type: "custom:live-style-card", frameless: true, card: { type: "markdown" } };
    expect(validateStyleCardConfig(cfg)).toBe(cfg);
  });

  it("requires card and card.type", () => {
    expect(() => validateStyleCardConfig({ type: "custom:live-style-card" })).toThrow(/card/);
    expect(() =>
      validateStyleCardConfig({ type: "custom:live-style-card", card: { content: "x" } }),
    ).toThrow(/card.type/);
  });

  it("rejects a non-map variables value", () => {
    expect(() =>
      validateStyleCardConfig({
        type: "custom:live-style-card",
        card: { type: "markdown" },
        variables: "--a: 1",
      }),
    ).toThrow(/variables/);
  });

  it("rejects a missing config", () => {
    expect(() => validateStyleCardConfig(undefined)).toThrow(/Invalid configuration/);
  });
});
