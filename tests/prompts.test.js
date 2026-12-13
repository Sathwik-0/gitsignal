import { describe, expect, test } from "vitest";
import { buildCompactPrompt, buildDetailedPrompt } from "@/lib/prompts";
import { repoData } from "./helpers/fixtures";

// gpt-oss-120b once returned the example's scores for every repo. Examples must describe
// each value instead of showing one the model could copy.
describe.each([
  ["compact", buildCompactPrompt],
  ["detailed", buildDetailedPrompt],
])("%s prompt", (_name, build) => {
  const prompt = build(repoData({ dependencyFile: null }));
  const template = prompt.slice(prompt.indexOf('"verdict"'));

  test("has no sample numbers or booleans to copy", () => {
    expect(template.match(/"\w+":\s*(?:-?\d|true|false).*/g)).toBeNull();
  });

  test("has no pre-chosen label, confidence or hiring signal", () => {
    expect(template).not.toMatch(/"label":\s*"Solid Work"/);
    expect(template).not.toMatch(/"confidence":\s*"high"/);
    expect(template).not.toMatch(/"hiringSignal":\s*"maybe"/);
  });
});
