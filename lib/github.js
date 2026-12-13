import { GITHUB_API_VERSION, GITHUB_TIMEOUT_MS } from "./config";
import { AppError, retryAfterToIso } from "./errors";

const GITHUB_API = "https://api.github.com";
const NO_README = "No README found.";
const MAX_COMMITS = 30;
const MAX_DEPENDENCY_CHARS = 2000;
const DEPENDENCY_FILES = ["package.json", "requirements.txt", "Pipfile", "go.mod", "pom.xml", "Cargo.toml"];
const TEST_NAME = /(test|spec|__tests__|jest|vitest|pytest|cypress)/i;
const DAY_MS = 86_400_000;

export function parseRepoUrl(url) {
  const match = url.trim().match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9-]+)\/([\w.-]+)(?:[/?#]|$)/i);
  const repo = match?.[2].replace(/\.git$/i, "");
  if (!repo || repo === "." || repo === "..") throw new AppError("INVALID_URL");
  return { owner: match[1], repo };
}

function getHeaders() {
  const token = process.env.GITHUB_TOKEN?.trim();
  return {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
    "User-Agent": "GitSignal",
    ...(token && { Authorization: `Bearer ${token}` }),
  };
}

function getResetTime(headers) {
  const reset = Number(headers.get("x-ratelimit-reset"));
  const isPrimaryLimit = headers.get("x-ratelimit-remaining") === "0" && reset > 0;
  return isPrimaryLimit ? new Date(reset * 1000).toISOString() : retryAfterToIso(headers.get("retry-after"));
}

function isRateLimited({ status, headers }, message) {
  if (status === 429) return true;
  if (status !== 403) return false;
  return headers.get("x-ratelimit-remaining") === "0" || headers.has("retry-after") || /rate limit/i.test(message);
}

async function toGitHubError(response, path) {
  const body = await response.json().catch(() => null);
  const message = body?.message ?? "no details";
  const detail = `GitHub ${response.status} for ${path}: ${message}`;

  if (response.status === 401) return new AppError("GITHUB_TOKEN_INVALID", { detail });
  if (isRateLimited(response, message)) {
    return new AppError("GITHUB_RATE_LIMITED", { detail, resetAt: getResetTime(response.headers) });
  }
  if (response.status === 403 || response.status === 451) return new AppError("GITHUB_FORBIDDEN", { detail });
  return new AppError("GITHUB_UNAVAILABLE", { detail });
}

/**
 * GET from GitHub. Returns null for the statuses in `missing`; throws an AppError for
 * every other failure so a limit or outage is never mistaken for "this repo has no README".
 */
async function githubGet(path, { missing = [404] } = {}) {
  let response;
  try {
    response = await fetch(`${GITHUB_API}${path}`, {
      headers: getHeaders(),
      cache: "no-store",
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    if (response.ok) return await response.json();
  } catch (error) {
    throw new AppError("GITHUB_UNAVAILABLE", { detail: `${path}: ${error.name}: ${error.message}` });
  }
  if (missing.includes(response.status)) return null;
  throw await toGitHubError(response, path);
}

const decodeContent = (file) => Buffer.from(file?.content ?? "", "base64").toString("utf-8");

function countDependencies(fileName, content) {
  if (fileName === "package.json") {
    try {
      const { dependencies = {}, devDependencies = {} } = JSON.parse(content);
      return Object.keys(dependencies).length + Object.keys(devDependencies).length;
    } catch {
      return null;
    }
  }
  if (fileName === "requirements.txt") {
    return content.split("\n").filter((line) => /^\s*[A-Za-z0-9]/.test(line)).length;
  }
  return null; // Other formats would need their own parser; "unknown" beats a wrong number.
}

async function fetchDependencies(repoPath, rootFiles) {
  const fileName = DEPENDENCY_FILES.find((name) => rootFiles.some((file) => file.name === name));
  if (!fileName) return { dependencyFile: null, dependencyFileName: null, dependencyCount: null };

  const content = decodeContent(await githubGet(`${repoPath}/contents/${fileName}`));
  return {
    dependencyFile: content.slice(0, MAX_DEPENDENCY_CHARS),
    dependencyFileName: fileName,
    dependencyCount: countDependencies(fileName, content),
  };
}

function findRedFlags({ info, hasReadme, rootFiles, commits }) {
  const isUnnoticed = info.open_issues_count === 0 && info.forks_count === 0 && info.stargazers_count === 0;
  const daySpan = commits.length > 0 ? (new Date(commits[0].date) - new Date(commits.at(-1).date)) / DAY_MS : 0;
  // A full page means older commits exist that we didn't fetch, so the span proves nothing.
  const hasWholeHistory = commits.length < MAX_COMMITS;
  return [
    !rootFiles.some((file) => file.name === ".gitignore") && "No .gitignore file",
    !hasReadme && "No README",
    !info.license && "No license",
    isUnnoticed && "No community engagement (0 stars, forks, issues)",
    hasWholeHistory && commits.length > 10 && daySpan < 2 && "All commits pushed in under 2 days — likely a one-time upload",
  ].filter(Boolean);
}

const toRepoInfo = (info) => ({
  name: info.name,
  fullName: info.full_name,
  description: info.description,
  language: info.language,
  stars: info.stargazers_count,
  forks: info.forks_count,
  openIssues: info.open_issues_count,
  createdAt: info.created_at,
  updatedAt: info.updated_at,
  pushedAt: info.pushed_at,
  size: info.size,
  topics: info.topics ?? [],
});

const toCommit = ({ commit }) => ({
  message: commit.message.split("\n")[0].slice(0, 120),
  date: commit.author?.date,
  author: commit.author?.name,
});

/** Collects everything the AI needs in at most 6 GitHub calls (5 without a dependency file). */
export async function fetchRepoData(owner, repo) {
  const info = await githubGet(`/repos/${owner}/${repo}`);
  if (!info) throw new AppError("REPO_NOT_FOUND");

  // Use the current name: old names of renamed repos cost an extra redirect per call.
  const repoPath = `/repos/${info.full_name}`;
  const [readmeFile, contents, commitList, languages] = await Promise.all([
    githubGet(`${repoPath}/readme`),
    githubGet(`${repoPath}/contents`),
    githubGet(`${repoPath}/commits?per_page=${MAX_COMMITS}`, { missing: [404, 409] }), // 409 = empty repo
    githubGet(`${repoPath}/languages`),
  ]);

  const rootFiles = contents ?? [];
  const commits = (commitList ?? []).map(toCommit);
  if (rootFiles.length === 0 && commits.length === 0) throw new AppError("REPO_EMPTY");

  const dependencies = await fetchDependencies(repoPath, rootFiles);
  const readme = readmeFile ? decodeContent(readmeFile) : "";
  const fileTree = rootFiles.map((file) => `${file.type === "dir" ? "📁" : "📄"} ${file.name}`);

  return {
    repoInfo: toRepoInfo(info),
    readme: readme || NO_README,
    readmeLength: readme.length,
    fileTree,
    ...dependencies,
    commits,
    languages: languages ?? {},
    testSignals: fileTree.filter((name) => TEST_NAME.test(name)),
    redFlags: findRedFlags({ info, hasReadme: Boolean(readme), rootFiles, commits }),
  };
}
