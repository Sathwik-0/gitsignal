// Every failure a visitor can see. `message` is shown to them, so never put
// provider responses, keys or stack traces in it; log those instead.
const ERRORS = {
  INVALID_URL: [400, "Please enter a GitHub repository URL like https://github.com/owner/repo."],
  VISITOR_LIMITED: [429, "You've used all your reports for this hour. The limit keeps GitSignal free for everyone."],
  GITHUB_TOKEN_INVALID: [503, "GitHub rejected GitSignal's access token because it is invalid or expired. Your repo is fine. The site owner needs to renew the token."],
  GITHUB_RATE_LIMITED: [429, "GitSignal has used up its GitHub request limit for now."],
  GITHUB_FORBIDDEN: [502, "GitHub refused access to this repository."],
  GITHUB_UNAVAILABLE: [502, "GitHub isn't responding properly right now. Please try again in a few minutes."],
  REPO_NOT_FOUND: [404, "This repository doesn't exist or is private. Check the spelling. GitSignal can only read public repos."],
  REPO_EMPTY: [422, "This repository is empty, so there is nothing to analyze yet."],
  AI_NOT_CONFIGURED: [503, "No AI provider is set up. The site owner needs to add GROQ_API_KEY or GEMINI_API_KEY."],
  AI_RATE_LIMITED: [429, "The AI provider's usage limit has been reached for now."],
  AI_UNAVAILABLE: [503, "The AI provider isn't available right now. Please try again in a few minutes."],
  AI_INVALID_OUTPUT: [502, "The AI returned an incomplete report twice, so we're not showing it. Please try again."],
  INTERNAL: [500, "Something went wrong on our side. Please try again."],
};

export class AppError extends Error {
  /**
   * @param {keyof typeof ERRORS} code
   * @param {{ resetAt?: string | null, detail?: string }} [options] `detail` is for server logs only
   */
  constructor(code, { resetAt = null, detail = "" } = {}) {
    const [status, message] = ERRORS[code];
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.resetAt = resetAt;
    this.detail = detail;
  }
}

/** Turns a Retry-After header (seconds or HTTP date) into an ISO time, or null. */
export function retryAfterToIso(value) {
  if (!value) return null;
  const seconds = Number(value);
  const time = Number.isFinite(seconds) ? Date.now() + seconds * 1000 : Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}
