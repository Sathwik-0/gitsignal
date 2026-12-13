import { describe, expect, test } from "vitest";
import { parseAnalysis, providerSchema } from "@/lib/analysis";
import { validAnalysis } from "./helpers/fixtures";

const good = validAnalysis();
const json = JSON.stringify(good);

describe("parseAnalysis", () => {
  test.each([
    ["plain JSON", json],
    ["fenced JSON", "```json\n" + json + "\n```"],
    ["text around the JSON", `Here is the report:\n${json}\nHope that helps!`],
    ["think tags", `<think>maybe {"score": 1}?</think>${json}`],
    ["reasoning text containing other JSON", `I could return {"verdict":"x"} or {broken. Final:\n${json}`],
  ])("accepts %s", (_name, raw) => {
    const result = parseAnalysis(raw);
    expect(result.ok).toBe(true);
    expect(result.analysis.verdict).toBe(good.verdict);
  });

  test("handles braces and quotes inside strings", () => {
    const raw = JSON.stringify(validAnalysis({ verdict: 'Uses "{ }" and } in text' }));
    expect(parseAnalysis(`x ${raw} y`).analysis.verdict).toBe('Uses "{ }" and } in text');
  });

  test("derives the label colour from the label", () => {
    expect(parseAnalysis(JSON.stringify({ ...good, labelColor: "red" })).analysis.labelColor).toBe("blue");
  });

  test.each([
    ["empty text", ""],
    ["null", null],
    ["prose", "Sorry, I cannot do that."],
    ["an empty object", "{}"],
    ["truncated JSON", json.slice(0, 400)],
    ["an empty verdict", JSON.stringify({ ...good, verdict: "  " })],
    ["no improvements", JSON.stringify({ ...good, improvements: [] })],
    ["an out-of-range score", JSON.stringify({ ...good, overallScore: 62 })],
    ["an unknown hiring signal", JSON.stringify({ ...good, hiringSignal: "hire" })],
  ])("rejects %s and says why", (_name, raw) => {
    const result = parseAnalysis(raw);
    expect(result.ok).toBe(false);
    expect(result.issues.length).toBeGreaterThan(0);
  });

  test("names the broken field so the repair prompt can be specific", () => {
    const { scores, ...rest } = good;
    expect(parseAnalysis(JSON.stringify(rest)).issues.join()).toContain("scores");
  });
});

test("provider schema meets strict-mode rules: closed objects with every field required", () => {
  const check = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "object") {
      expect(node.additionalProperties).toBe(false);
      expect([...node.required].sort()).toEqual(Object.keys(node.properties).sort());
    }
    Object.values(node).forEach(check);
  };
  check(providerSchema);
  expect(providerSchema.type).toBe("object");
  expect(JSON.stringify(providerSchema)).not.toMatch(/minLength|minItems|minimum|\$schema/);
});
