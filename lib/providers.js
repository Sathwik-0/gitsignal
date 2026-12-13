import { providerSchema } from "./analysis";
import {
  AI_TIMEOUT_MS,
  GEMINI_MAX_OUTPUT_TOKENS,
  GROQ_MAX_OUTPUT_TOKENS,
  getGeminiModel,
  getGroqModel,
} from "./config";
import { AppError, retryAfterToIso } from "./errors";
import { buildCompactPrompt, buildDetailedPrompt } from "./prompts";

const SYSTEM_PROMPT =
  "You are a senior engineer doing repo reviews. Return ONLY valid JSON. No markdown. No backticks. No text outside the JSON object. Be specific to the repo data — never generic.";

async function postJson(provider, url, { headers, body, deadline }) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new AppError("AI_UNAVAILABLE", { detail: `${provider}: no time left` });
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Math.min(AI_TIMEOUT_MS, remaining)),
    });
    const raw = await response.text();
    return { response, data: parseBody(raw) };
  } catch (error) {
    throw new AppError("AI_UNAVAILABLE", { detail: `${provider}: ${error.name}: ${error.message}` });
  }
}

// Outage pages are often HTML; the status code still says what happened.
function parseBody(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function toProviderError(provider, model, response, data) {
  const detail = `${provider} ${response.status} (model ${model}): ${data?.error?.message ?? "no details"}`;
  if (response.status === 429) {
    return new AppError("AI_RATE_LIMITED", { detail, resetAt: retryAfterToIso(response.headers.get("retry-after")) });
  }
  const hint = response.status === 404 ? " Model may be retired: see lib/config.js." : "";
  return new AppError("AI_UNAVAILABLE", { detail: detail + hint });
}

// Groq answers 400 when the model's own output broke the schema. That is bad output, not an outage.
const isGroqSchemaFailure = (response, data) =>
  response.status === 400 &&
  (data?.error?.code === "json_validate_failed" || /generated json/i.test(data?.error?.message ?? ""));

async function askGroq(prompt, deadline) {
  const model = getGroqModel();
  const body = {
    model,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: prompt },
    ],
    temperature: 0.1,
    max_completion_tokens: GROQ_MAX_OUTPUT_TOKENS,
    // These two options are for gpt-oss models; other models may reject them.
    ...(model.includes("gpt-oss") && { reasoning_effort: "low", include_reasoning: false }),
    response_format: {
      type: "json_schema",
      json_schema: { name: "repo_analysis", strict: true, schema: providerSchema },
    },
  };
  const headers = { Authorization: `Bearer ${process.env.GROQ_API_KEY}` };
  const url = "https://api.groq.com/openai/v1/chat/completions";
  const { response, data } = await postJson("Groq", url, { headers, body, deadline });

  if (isGroqSchemaFailure(response, data)) return data.error.failed_generation ?? "";
  if (!response.ok) throw toProviderError("Groq", model, response, data);
  return data?.choices?.[0]?.message?.content ?? "";
}

async function askGemini(prompt, deadline) {
  const model = getGeminiModel();
  const body = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    // No temperature: current Gemini models ignore it and future ones will reject it.
    generationConfig: {
      maxOutputTokens: GEMINI_MAX_OUTPUT_TOKENS,
      responseMimeType: "application/json",
      responseJsonSchema: providerSchema,
    },
  };
  const headers = { "x-goog-api-key": process.env.GEMINI_API_KEY };
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const { response, data } = await postJson("Gemini", url, { headers, body, deadline });

  if (!response.ok) throw toProviderError("Gemini", model, response, data);
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  return parts
    .filter((part) => !part.thought)
    .map((part) => part.text ?? "")
    .join("");
}

export const groq = {
  name: "Groq",
  isConfigured: () => Boolean(process.env.GROQ_API_KEY),
  getModel: getGroqModel,
  buildPrompt: buildCompactPrompt,
  ask: askGroq,
};

export const gemini = {
  name: "Gemini",
  isConfigured: () => Boolean(process.env.GEMINI_API_KEY),
  getModel: getGeminiModel,
  buildPrompt: buildDetailedPrompt,
  ask: askGemini,
};
