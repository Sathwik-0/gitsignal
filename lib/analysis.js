import { z } from "zod";

const LABEL_COLORS = {
  "Tutorial Clone": "red",
  "Decent but Common": "amber",
  "Solid Work": "blue",
  Impressive: "green",
  Exceptional: "green",
};

const text = z.string().trim().min(1);
const textList = z.array(text);
const score = z.number().min(0).max(10);
const percent = z.number().min(0).max(100);
const count = z.number().min(0);
const level = z.enum(["low", "medium", "high"]);
const scored = z.object({ score, reason: text });

export const analysisSchema = z.object({
  verdict: text,
  overallScore: score,
  label: z.enum(Object.keys(LABEL_COLORS)),
  scores: z.object({
    signalVsNoise: scored,
    originality: scored,
    codeQuality: scored,
    commitQuality: scored,
    recruiterImpact: scored,
  }),
  signalNoisePercent: z.object({ signal: percent, noise: percent }),
  tutorialDetection: z.object({ isTutorial: z.boolean(), confidence: level, reason: text }),
  whatImpresses: textList,
  whatConcerns: textList,
  skillSignals: z.object({ demonstrated: textList, missing: textList }),
  commitAnalysis: z.object({
    totalAnalyzed: count,
    meaningfulCount: count,
    pattern: text,
    verdict: text,
    bestCommit: z.string().nullable(),
    worstPattern: z.string().nullable(),
  }),
  dependencyAnalysis: z.object({
    count: count.nullable(),
    verdict: text,
    redFlags: textList,
    greenFlags: textList,
  }),
  readmeQuality: z.object({
    score,
    hasPurpose: z.boolean(),
    hasSetupInstructions: z.boolean(),
    hasScreenshots: z.boolean(),
    hasTechStack: z.boolean(),
    verdict: text,
    missingElements: textList,
  }),
  testCoverage: z.object({ hasTests: z.boolean(), verdict: text }),
  redFlags: textList,
  improvements: z
    .array(z.object({ priority: level, title: text, what: text, why: text, effort: level }))
    .min(1),
  recruiterPOV: text,
  hiringSignal: z.enum(["pass", "maybe", "proceed"]),
  hiringSignalReason: text,
});

// Providers support only part of JSON Schema. Ranges and lengths are left out here
// and checked by parseAnalysis instead.
const UNSUPPORTED_KEYWORDS = new Set(["$schema", "minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum"]);

function withoutUnsupportedKeywords(node) {
  if (Array.isArray(node)) return node.map(withoutUnsupportedKeywords);
  if (!node || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node)
      .filter(([key]) => !UNSUPPORTED_KEYWORDS.has(key))
      .map(([key, value]) => [key, withoutUnsupportedKeywords(value)])
  );
}

/** JSON Schema sent to the AI providers so they generate the right shape. */
export const providerSchema = withoutUnsupportedKeywords(z.toJSONSchema(analysisSchema));

/** Index just past the object starting at `start`, or -1 if it never closes. */
function findObjectEnd(source, start) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < source.length; i++) {
    const char = source[i];
    if (inString) {
      if (char === "\\") i++;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return i + 1;
  }
  return -1;
}

function tryParseObject(source) {
  try {
    return JSON.parse(source);
  } catch {
    return null;
  }
}

/** All complete top-level JSON objects in the text, ignoring fences and prose around them. */
function extractObjects(source) {
  const objects = [];
  let position = source.indexOf("{");
  while (position !== -1) {
    const end = findObjectEnd(source, position);
    const value = end === -1 ? null : tryParseObject(source.slice(position, end));
    if (value) objects.push(value);
    position = source.indexOf("{", value ? end : position + 1);
  }
  return objects;
}

const describeIssues = (error) =>
  error.issues.slice(0, 12).map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`);

/**
 * Reads a model's answer.
 * @returns {{ ok: true, analysis: object } | { ok: false, issues: string[] }}
 */
export function parseAnalysis(raw) {
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, issues: ["The answer was empty."] };

  const objects = extractObjects(raw.replace(/<think>[\s\S]*?<\/think>/gi, ""));
  if (objects.length === 0) return { ok: false, issues: ["The answer had no complete JSON object."] };

  const results = objects.map((value) => analysisSchema.safeParse(value));
  const valid = results.findLast((result) => result.success);
  if (!valid) return { ok: false, issues: describeIssues(results.at(-1).error) };

  return { ok: true, analysis: { ...valid.data, labelColor: LABEL_COLORS[valid.data.label] } };
}
