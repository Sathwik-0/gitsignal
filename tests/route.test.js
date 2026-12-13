import { beforeEach, describe, expect, test, vi } from "vitest";
import { GET, POST } from "@/app/api/analyze/route";
import { resetMemoryCounters } from "@/lib/rateLimit";
import { fakeGitHub, jsonResponse, validAnalysis } from "./helpers/fixtures";

const post = (body) => POST(new Request("http://localhost/api/analyze", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
const repoUrl = "https://github.com/octo/demo";
let aiText;

function mockNetwork(overrides) {
  const github = fakeGitHub(overrides);
  vi.mocked(fetch).mockImplementation(async (url) =>
    String(url).startsWith("https://generativelanguage")
      ? jsonResponse({ candidates: [{ content: { parts: [{ text: aiText }] } }] })
      : github(url));
}

beforeEach(() => {
  resetMemoryCounters();
  aiText = JSON.stringify(validAnalysis());
  vi.stubEnv("GEMINI_API_KEY", "super-secret-value");
  mockNetwork();
});

describe("POST /api/analyze", () => {
  test("returns a complete report and the model that really ran", async () => {
    const res = await post({ repoUrl });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ success: true, owner: "octo", repo: "demo", modelUsed: "gemini-3.5-flash-lite" });
    expect(body.analysis.verdict).toBe(validAnalysis().verdict);
  });

  test.each([["{not json"], [{}], [{ repoUrl: 5 }], [{ repoUrl: "nope" }], ["null"]])("rejects bad input %j", async (input) => {
    const res = await post(input);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("INVALID_URL");
  });

  test("never reports a broken AI answer as success", async () => {
    aiText = "{}";
    const res = await post({ repoUrl });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ success: false, code: "AI_INVALID_OUTPUT" });
  });

  test("passes on the reset time and a Retry-After header", async () => {
    const reset = Math.floor(Date.now() / 1000) + 600;
    mockNetwork({ "": () => jsonResponse({}, { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) } }) });
    const res = await post({ repoUrl });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(500);
    expect(await res.json()).toMatchObject({ code: "GITHUB_RATE_LIMITED", resetAt: new Date(reset * 1000).toISOString() });
  });

  test("stops a visitor's sixth report before using any GitHub or AI quota", async () => {
    for (let i = 0; i < 5; i++) expect((await post({ repoUrl })).status).toBe(200);
    vi.mocked(fetch).mockClear();
    const res = await post({ repoUrl });
    expect(res.status).toBe(429);
    expect((await res.json()).code).toBe("VISITOR_LIMITED");
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(3500);
    expect(fetch).not.toHaveBeenCalled();
  });

  test("a mistyped URL doesn't use up the allowance", async () => {
    for (let i = 0; i < 8; i++) await post({ repoUrl: "nope" });
    expect((await post({ repoUrl })).status).toBe(200);
  });

  test("makes no GitHub calls when no AI key is set", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const res = await post({ repoUrl });
    expect((await res.json()).code).toBe("AI_NOT_CONFIGURED");
    expect(fetch).not.toHaveBeenCalled();
  });
});

test("GET shows which settings exist but no part of any key", async () => {
  const text = await (await GET()).text();
  expect(JSON.parse(text).configured).toEqual({ GROQ_API_KEY: false, GEMINI_API_KEY: true, GITHUB_TOKEN: false, VISITOR_LIMIT_REDIS: false });
  expect(text).not.toContain("super-se");
});
