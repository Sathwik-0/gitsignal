import { beforeEach, describe, expect, test, vi } from "vitest";
import { analyzeWithAI } from "@/lib/ai";
import { jsonResponse, repoData, validAnalysis } from "./helpers/fixtures";

const good = JSON.stringify(validAnalysis());
const groqReply = (content, finish_reason = "stop") => jsonResponse({ choices: [{ message: { role: "assistant", content }, finish_reason }] });
const geminiReply = (text, finishReason = "STOP") => jsonResponse({ candidates: [{ content: { parts: [{ text }] }, finishReason }] });

let groq, gemini;
beforeEach(() => {
  groq = vi.fn(async () => groqReply(good));
  gemini = vi.fn(async () => geminiReply(good));
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input?.url ?? input);
    const body = JSON.parse(init.body);
    if (url.startsWith("https://api.groq.com/")) return groq(body, url, init);
    if (url.startsWith("https://generativelanguage.googleapis.com/")) return gemini(body, url, init);
    throw new Error(`unexpected ${url}`);
  });
});
const withKeys = ({ groqKey = "", geminiKey = "" }) => {
  vi.stubEnv("GROQ_API_KEY", groqKey);
  vi.stubEnv("GEMINI_API_KEY", geminiKey);
};
const both = { groqKey: "g", geminiKey: "m" };
const failure = (data = repoData()) => analyzeWithAI(data).catch((e) => e);

describe("provider choice", () => {
  test("uses Groq for small READMEs with the current default model", async () => {
    withKeys(both);
    const result = await analyzeWithAI(repoData());
    expect(result.modelUsed).toBe("openai/gpt-oss-120b");
    const body = groq.mock.calls[0][0];
    expect(body).toMatchObject({ model: "openai/gpt-oss-120b", include_reasoning: false, reasoning_effort: "low" });
    expect(body.response_format).toMatchObject({ type: "json_schema", json_schema: { strict: true } });
    expect(gemini).not.toHaveBeenCalled();
  });

  test("uses Gemini for large READMEs and keeps the key out of the URL", async () => {
    withKeys(both);
    const result = await analyzeWithAI(repoData({ readmeLength: 5000 }));
    expect(result.modelUsed).toBe("gemini-3.5-flash-lite");
    const [body, url, init] = gemini.mock.calls[0];
    expect(url).not.toContain("key=");
    expect(init.headers["x-goog-api-key"]).toBe("m");
    expect(body.generationConfig).not.toHaveProperty("temperature");
    expect(groq).not.toHaveBeenCalled();
  });

  test("model names come from env vars", async () => {
    withKeys(both);
    vi.stubEnv("GROQ_MODEL", "some/new-model");
    expect((await analyzeWithAI(repoData())).modelUsed).toBe("some/new-model");
  });

  test("falls back to the other provider in both directions", async () => {
    withKeys(both);
    groq.mockImplementation(async () => jsonResponse({ error: { message: "slow down" } }, { status: 429 }));
    expect((await analyzeWithAI(repoData())).modelUsed).toBe("gemini-3.5-flash-lite");
    groq.mockImplementation(async () => groqReply(good));
    gemini.mockImplementation(async () => jsonResponse({}, { status: 503 }));
    expect((await analyzeWithAI(repoData({ readmeLength: 5000 }))).modelUsed).toBe("openai/gpt-oss-120b");
  });

  test("never contacts a provider without a key", async () => {
    withKeys({ geminiKey: "m" });
    await analyzeWithAI(repoData());
    expect(groq).not.toHaveBeenCalled();
    withKeys({});
    expect(await failure()).toMatchObject({ code: "AI_NOT_CONFIGURED" });
  });
});

describe("bad output", () => {
  test("repairs once, telling the model what was wrong", async () => {
    withKeys({ groqKey: "g" });
    groq.mockImplementationOnce(async () => groqReply('{"verdict":"only this"}'));
    expect((await analyzeWithAI(repoData())).analysis.overallScore).toBe(6.2);
    expect(groq).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(groq.mock.calls[1][0].messages)).toContain("overallScore");
  });

  test("gives a clear error after one failed repair", async () => {
    withKeys({ groqKey: "g" });
    groq.mockImplementation(async () => groqReply("{}"));
    expect(await failure()).toMatchObject({ code: "AI_INVALID_OUTPUT", status: 502 });
    expect(groq).toHaveBeenCalledTimes(2);
  });

  test("treats empty content and Groq's schema failure as bad output, not an outage", async () => {
    withKeys({ groqKey: "g" });
    groq.mockImplementationOnce(async () => groqReply(null, "length"));
    expect((await analyzeWithAI(repoData())).analysis).toBeTruthy();
    groq.mockImplementationOnce(async () => jsonResponse({ error: { message: "Generated JSON does not match the expected schema. Please adjust your prompt.", code: "json_validate_failed" } }, { status: 400 }));
    expect((await analyzeWithAI(repoData())).analysis).toBeTruthy();
  });

  test("ignores Gemini thought parts", async () => {
    withKeys({ geminiKey: "m" });
    gemini.mockImplementation(async () => jsonResponse({ candidates: [{ content: { parts: [{ text: "hmm {", thought: true }, { text: good }] } }] }));
    expect((await analyzeWithAI(repoData())).analysis.label).toBe("Solid Work");
  });
});

describe("provider failures", () => {
  test("reports rate limits with a retry time and makes no extra calls", async () => {
    withKeys({ groqKey: "g" });
    groq.mockImplementation(async () => jsonResponse({ error: { message: "limit" } }, { status: 429, headers: { "retry-after": "30" } }));
    const error = await failure();
    expect(error).toMatchObject({ code: "AI_RATE_LIMITED", status: 429 });
    expect(new Date(error.resetAt).getTime()).toBeGreaterThan(Date.now() + 20_000);
    expect(groq).toHaveBeenCalledTimes(1);
  });

  test.each([401, 404, 500, 503])("reports status %i as unavailable without leaking details", async (status) => {
    withKeys({ geminiKey: "secret-key" });
    gemini.mockImplementation(async () => jsonResponse({ error: { message: "internal secret-key detail" } }, { status }));
    const error = await failure();
    expect(error).toMatchObject({ code: "AI_UNAVAILABLE", status: 503 });
    expect(error.message).not.toContain("secret-key");
  });

  test("stops when the time budget is gone", async () => {
    withKeys(both);
    const error = await analyzeWithAI(repoData(), { deadline: Date.now() - 1 }).catch((e) => e);
    expect(error.code).toBe("AI_UNAVAILABLE");
    expect(fetch).not.toHaveBeenCalled();
  });
});

test("facts we already know override the model's guesses", async () => {
  withKeys({ groqKey: "g" });
  const { analysis } = await analyzeWithAI(repoData({ dependencyCount: 7 }));
  expect(analysis.dependencyAnalysis.count).toBe(7);
  expect(analysis.commitAnalysis.totalAnalyzed).toBe(2);
});

test("a worst-case Groq request fits the free tier's 8K tokens per minute", async () => {
  withKeys({ groqKey: "g" });
  await analyzeWithAI(repoData({
    readme: "word ".repeat(800), readmeLength: 4000,
    fileTree: Array.from({ length: 80 }, (_, i) => `📄 some-long-file-name-${i}.js`),
    dependencyFile: "x".repeat(2000),
    commits: Array.from({ length: 30 }, () => ({ message: "m".repeat(120), date: "2026-01-03T00:00:00Z", author: "o" })),
  }));
  const body = groq.mock.calls[0][0];
  const promptTokens = JSON.stringify([body.messages, body.response_format]).length / 4;
  expect(promptTokens + body.max_completion_tokens).toBeLessThan(8000);
});
