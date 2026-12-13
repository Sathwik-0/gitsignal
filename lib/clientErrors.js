const TITLES = {
  INVALID_URL: "That doesn't look like a GitHub repo",
  VISITOR_LIMITED: "Hourly limit reached",
  GITHUB_TOKEN_INVALID: "GitHub access needs renewing",
  GITHUB_RATE_LIMITED: "GitHub limit reached",
  GITHUB_FORBIDDEN: "GitHub refused access",
  GITHUB_UNAVAILABLE: "GitHub is having trouble",
  REPO_NOT_FOUND: "Repository not found",
  REPO_EMPTY: "Nothing to analyze yet",
  AI_NOT_CONFIGURED: "AI isn't set up",
  AI_RATE_LIMITED: "AI limit reached",
  AI_UNAVAILABLE: "AI is unavailable",
  AI_INVALID_OUTPUT: "The report came back broken",
  NETWORK: "Can't reach GitSignal",
};

function formatResetTime(resetAt) {
  const date = new Date(resetAt);
  if (!resetAt || Number.isNaN(date.getTime())) return null;
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const isToday = date.toDateString() === new Date().toDateString();
  return isToday ? time : `${time} on ${date.toLocaleDateString()}`;
}

/** Converts an /api/analyze error body into text for the visitor, in their own time zone. */
export function describeError(body) {
  const message = body?.error || "The server didn't send a usable answer. Please try again.";
  const resetTime = formatResetTime(body?.resetAt);
  return {
    title: TITLES[body?.code] ?? "Analysis failed",
    message: resetTime ? `${message} You can try again after ${resetTime}.` : message,
  };
}
