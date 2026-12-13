// The one place for model names. When a provider retires a model, set the env var
// (or change the default here). Current lists:
//   Groq:   https://console.groq.com/docs/deprecations
//   Gemini: https://ai.google.dev/gemini-api/docs/deprecations
const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

// Read at call time so blank env vars fall back to the defaults.
export const getGroqModel = () => process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;
export const getGeminiModel = () => process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;

/** READMEs longer than this (characters) go to Gemini first. */
export const GEMINI_README_THRESHOLD = 4000;

// Groq counts prompt + max output against its free limit of 8K tokens per minute.
export const GROQ_MAX_OUTPUT_TOKENS = 3000;
export const GEMINI_MAX_OUTPUT_TOKENS = 8000;

export const GITHUB_API_VERSION = "2026-03-10";
export const GITHUB_TIMEOUT_MS = 8_000;
export const AI_TIMEOUT_MS = 25_000;

/** Must stay below the route's maxDuration (60s) so users get our error, not a Vercel timeout. */
export const REQUEST_BUDGET_MS = 55_000;
