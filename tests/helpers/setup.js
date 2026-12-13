import { afterEach, beforeEach, vi } from "vitest";

// Safety net: no test may reach the real network (Groq quota is shared with another app).
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    throw new Error(`Unexpected network call in a test: ${url}`);
  }));
  vi.stubEnv("GITHUB_TOKEN", "");
  vi.stubEnv("GROQ_API_KEY", "");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("KV_REST_API_URL", "");
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("GROQ_MODEL", "");
  vi.stubEnv("GEMINI_MODEL", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
