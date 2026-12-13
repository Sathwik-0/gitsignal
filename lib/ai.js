import { parseAnalysis } from "./analysis";
import { GEMINI_README_THRESHOLD, REQUEST_BUDGET_MS } from "./config";
import { AppError } from "./errors";
import { gemini, groq } from "./providers";

const MAX_QUOTED_ANSWER_CHARS = 6000;

export const hasAIProvider = () => groq.isConfigured() || gemini.isConfigured();

function buildRepairPrompt(prompt, badAnswer, issues) {
  return `${prompt}

Your previous answer could not be used. Problems:
${issues.map((issue) => `- ${issue}`).join("\n")}

Previous answer:
${badAnswer.slice(0, MAX_QUOTED_ANSWER_CHARS) || "(empty)"}

Return the complete corrected JSON object and nothing else.`;
}

/** Asks one provider, with a single repair attempt if the answer isn't a complete report. */
async function askWithRepair(provider, data, deadline) {
  const prompt = provider.buildPrompt(data);
  const firstAnswer = await provider.ask(prompt, deadline);
  const first = parseAnalysis(firstAnswer);
  if (first.ok) return first.analysis;

  console.warn(`[GitSignal] ${provider.name} answer needs repair:`, first.issues.join("; "));
  const second = parseAnalysis(await provider.ask(buildRepairPrompt(prompt, firstAnswer, first.issues), deadline));
  if (second.ok) return second.analysis;

  throw new AppError("AI_INVALID_OUTPUT", { detail: `${provider.name}: ${second.issues.join("; ")}` });
}

/** Replaces the model's guesses with numbers we already know. */
function withKnownFacts(analysis, data) {
  const totalAnalyzed = data.commits.length;
  const { signal } = analysis.signalNoisePercent;
  return {
    ...analysis,
    signalNoisePercent: { signal, noise: 100 - signal },
    commitAnalysis: {
      ...analysis.commitAnalysis,
      totalAnalyzed,
      meaningfulCount: Math.min(analysis.commitAnalysis.meaningfulCount, totalAnalyzed),
    },
    dependencyAnalysis: { ...analysis.dependencyAnalysis, count: data.dependencyCount },
  };
}

// When every provider fails, show the reason most useful to the visitor.
const ERROR_PRIORITY = ["AI_RATE_LIMITED", "AI_INVALID_OUTPUT", "AI_UNAVAILABLE"];

function pickError(errors) {
  return [...errors].sort((a, b) => ERROR_PRIORITY.indexOf(a.code) - ERROR_PRIORITY.indexOf(b.code))[0];
}

/**
 * Produces a validated report, falling back to the second provider if the first fails.
 * @returns {Promise<{ analysis: object, modelUsed: string }>}
 */
export async function analyzeWithAI(data, { deadline = Date.now() + REQUEST_BUDGET_MS } = {}) {
  const preferred = data.readmeLength > GEMINI_README_THRESHOLD ? [gemini, groq] : [groq, gemini];
  const providers = preferred.filter((provider) => provider.isConfigured());
  if (providers.length === 0) throw new AppError("AI_NOT_CONFIGURED");

  const errors = [];
  for (const provider of providers) {
    try {
      const analysis = await askWithRepair(provider, data, deadline);
      return { analysis: withKnownFacts(analysis, data), modelUsed: provider.getModel() };
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      console.warn(`[GitSignal] ${provider.name} failed:`, error.code, error.detail);
      errors.push(error);
    }
  }
  throw pickError(errors);
}
