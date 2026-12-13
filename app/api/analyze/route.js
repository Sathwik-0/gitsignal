import { analyzeWithAI, hasAIProvider } from "@/lib/ai";
import { REQUEST_BUDGET_MS, getGeminiModel, getGroqModel } from "@/lib/config";
import { AppError } from "@/lib/errors";
import { fetchRepoData, parseRepoUrl } from "@/lib/github";
import { enforceRateLimit, isRedisConfigured } from "@/lib/rateLimit";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

async function readRepoUrl(req) {
  const body = await req.json().catch(() => null);
  if (typeof body?.repoUrl !== "string") throw new AppError("INVALID_URL");
  return parseRepoUrl(body.repoUrl);
}

function toErrorResponse(error) {
  const appError = error instanceof AppError ? error : new AppError("INTERNAL", { detail: error?.stack });
  console.error(`[GitSignal] ${appError.code}:`, appError.detail || appError.message);

  const { code, message, status, resetAt } = appError;
  const waitSeconds = resetAt ? Math.max(1, Math.ceil((new Date(resetAt) - Date.now()) / 1000)) : null;
  return Response.json(
    { success: false, code, error: message, resetAt },
    { status, headers: waitSeconds ? { "Retry-After": String(waitSeconds) } : {} }
  );
}

export async function POST(req) {
  const deadline = Date.now() + REQUEST_BUDGET_MS;
  try {
    const { owner, repo } = await readRepoUrl(req);
    if (!hasAIProvider()) throw new AppError("AI_NOT_CONFIGURED");
    await enforceRateLimit(req.headers);

    const githubData = await fetchRepoData(owner, repo);
    const { analysis, modelUsed } = await analyzeWithAI(githubData, { deadline });

    return Response.json({
      success: true,
      owner,
      repo,
      repoInfo: githubData.repoInfo,
      analysis,
      modelUsed,
      analyzedAt: new Date().toISOString(),
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

// GET /api/analyze: check the setup without running an analysis. This page is public,
// so it must never include any part of a key.
export async function GET() {
  const isSet = (name) => Boolean(process.env[name]);
  return Response.json({
    status: "ok",
    configured: {
      GROQ_API_KEY: isSet("GROQ_API_KEY"),
      GEMINI_API_KEY: isSet("GEMINI_API_KEY"),
      GITHUB_TOKEN: isSet("GITHUB_TOKEN"),
      VISITOR_LIMIT_REDIS: isRedisConfigured(),
    },
    models: { groq: getGroqModel(), gemini: getGeminiModel() },
  });
}
