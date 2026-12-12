import { describe, it, expect } from "vitest";
import {
  collectTemplates,
  composeTemplate,
  isTemplate,
  parseTemplateResult,
  renderedVariables,
  resolveBar,
} from "../src/card/style-templates";
import { cardStyleVariables } from "../src/card/style-vars";

// ---------------------------------------------------------------------------
// isTemplate / collectTemplates
// ---------------------------------------------------------------------------
describe("collectTemplates", () => {
  it("detects templates", () => {
    expect(isTemplate("{{ 1 }}")).toBe(true);
    expect(isTemplate("{% if x %}a{% endif %}")).toBe(true);
    expect(isTemplate("18px")).toBe(false);
    expect(isTemplate(5)).toBe(false);
  });

  it("collects templated variables and bar fields only", () => {
    expect(
      collectTemplates({
        variables: { "--a": "1px", b: "{{ 2 }}px", "--bad name": "{{ 3 }}" },
        bar: { value: "{{ 50 }}", color: "red", opacity: "{{ 1 }}" },
      }),
    ).toEqual({ "var:--b": "{{ 2 }}px", "bar:value": "{{ 50 }}", "bar:opacity": "{{ 1 }}" });
  });

  it("returns nothing without templates", () => {
    expect(collectTemplates({ variables: { "--a": "1px" }, bar: { value: 40 } })).toEqual({});
  });

  it("static variables never include template values", () => {
    expect(cardStyleVariables({ variables: { "--a": "1px", "--b": "{{ 2 }}" } })).toEqual({
      "--a": "1px",
    });
  });
});

// ---------------------------------------------------------------------------
// composeTemplate
// ---------------------------------------------------------------------------
describe("composeTemplate", () => {
  it("is undefined with nothing to render", () => {
    expect(composeTemplate({})).toBeUndefined();
  });

  it("builds one template returning a JSON object", () => {
    const t = composeTemplate({ "var:--a": "{{ x }}", "bar:value": "{{ y }}" }, "{% set x = 1 %}");
    expect(t).toBe(
      "{% set x = 1 %}" +
        "{% set _lsc0 %}{{ x }}{% endset %}" +
        "{% set _lsc1 %}{{ y }}{% endset %}" +
        '{{ {"var:--a": _lsc0 | trim, "bar:value": _lsc1 | trim} | to_json }}',
    );
  });

  it("ignores an empty setup", () => {
    expect(composeTemplate({ "bar:value": "{{ 1 }}" }, "  ")?.startsWith("{% set _lsc0")).toBe(
      true,
    );
  });
});

// ---------------------------------------------------------------------------
// parseTemplateResult / renderedVariables
// ---------------------------------------------------------------------------
describe("parseTemplateResult", () => {
  it("parses JSON text and objects", () => {
    expect(parseTemplateResult('{"var:--a": " 1px ", "bar:value": 40}')).toEqual({
      "var:--a": "1px",
      "bar:value": "40",
    });
    expect(parseTemplateResult({ "var:--a": "2px" })).toEqual({ "var:--a": "2px" });
  });

  it("returns nothing for invalid results", () => {
    expect(parseTemplateResult("not json")).toEqual({});
    expect(parseTemplateResult("[1]")).toEqual({});
    expect(parseTemplateResult(undefined)).toEqual({});
  });

  it("keeps only safe variable values", () => {
    expect(
      renderedVariables({
        "var:--a": "red",
        "var:--b": "red; x: y",
        "var:--c": "",
        "bar:value": "4",
      }),
    ).toEqual({ "--a": "red" });
  });
});

// ---------------------------------------------------------------------------
// resolveBar
// ---------------------------------------------------------------------------
describe("resolveBar", () => {
  it("is undefined without a bar or before the template rendered", () => {
    expect(resolveBar(undefined, {})).toBeUndefined();
    expect(resolveBar({ value: "{{ 1 }}" }, {})).toBeUndefined();
  });

  it("uses defaults for a static value", () => {
    expect(resolveBar({ value: 40 }, {})).toEqual({
      percent: 40,
      color: "var(--primary-color)",
      track: "rgba(255,255,255,.10)",
      opacity: 1,
      height: 6,
      inset: 16,
      bottom: 10,
      radius: 3,
    });
  });

  it("reads templated fields and clamps", () => {
    const bar = resolveBar(
      { value: "{{ v }}", color: "{{ c }}", opacity: "{{ o }}", height: 4 },
      {
        "bar:value": "130",
        "bar:color": "linear-gradient(90deg,#2ee6c5,#3aa0ff)",
        "bar:opacity": "0.5",
      },
    );
    expect(bar?.percent).toBe(100);
    expect(bar?.color).toBe("linear-gradient(90deg,#2ee6c5,#3aa0ff)");
    expect(bar?.opacity).toBe(0.5);
    expect(bar?.height).toBe(4);
  });

  it("falls back on unsafe or non-numeric values", () => {
    const bar = resolveBar(
      { value: "{{ v }}", color: "{{ c }}" },
      {
        "bar:value": "abc",
        "bar:color": "red; x",
      },
    );
    expect(bar?.percent).toBe(0);
    expect(bar?.color).toBe("var(--primary-color)");
  });
});
