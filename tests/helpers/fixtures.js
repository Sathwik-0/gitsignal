export function validAnalysis(overrides = {}) {
  const score = (value) => ({ score: value, reason: "lib/ai.js keeps the model calls in one place" });
  return {
    verdict: "lib/github.js shows real thought about failure cases.",
    overallScore: 6.2,
    label: "Solid Work",
    scores: {
      signalVsNoise: score(6),
      originality: score(4.5),
      codeQuality: score(7),
      commitQuality: score(3.5),
      recruiterImpact: score(5.8),
    },
    signalNoisePercent: { signal: 60, noise: 40 },
    tutorialDetection: { isTutorial: false, confidence: "high", reason: "Custom routing in lib/ai.js" },
    whatImpresses: ["Clear split between lib and app"],
    whatConcerns: ["No tests folder"],
    skillSignals: { demonstrated: ["API design"], missing: ["Testing"] },
    commitAnalysis: {
      totalAnalyzed: 2,
      meaningfulCount: 1,
      pattern: "Short burst",
      verdict: "Too few commits to judge",
      bestCommit: "feat: add analysis",
      worstPattern: null,
    },
    dependencyAnalysis: { count: 2, verdict: "Lean", redFlags: [], greenFlags: ["next"] },
    readmeQuality: {
      score: 6,
      hasPurpose: true,
      hasSetupInstructions: true,
      hasScreenshots: false,
      hasTechStack: true,
      verdict: "Good setup section",
      missingElements: ["Screenshot"],
    },
    testCoverage: { hasTests: false, verdict: "Test parseRepoUrl first" },
    redFlags: [],
    improvements: [
      { priority: "high", title: "Test the URL parser", what: "Cover parseRepoUrl", why: "Shows rigour", effort: "low" },
    ],
    recruiterPOV: "Promising small project. I would talk to them.",
    hiringSignal: "maybe",
    hiringSignalReason: "Good structure but no tests",
    ...overrides,
  };
}

export function repoData(overrides = {}) {
  return {
    repoInfo: {
      name: "demo", fullName: "octo/demo", description: "Demo", language: "JavaScript",
      stars: 1, forks: 0, openIssues: 0, createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-03T00:00:00Z", pushedAt: "2026-01-03T00:00:00Z", size: 10, topics: [],
    },
    readme: "# Demo",
    readmeLength: 6,
    fileTree: ["📁 lib", "📄 package.json"],
    dependencyFile: '{"dependencies":{"next":"15"}}',
    dependencyFileName: "package.json",
    dependencyCount: 1,
    commits: [
      { message: "feat: add analysis", date: "2026-01-03T00:00:00Z", author: "octo" },
      { message: "init", date: "2026-01-01T00:00:00Z", author: "octo" },
    ],
    languages: { JavaScript: 100 },
    testSignals: [],
    redFlags: [],
    ...overrides,
  };
}

export function jsonResponse(body, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

const base64 = (text) => Buffer.from(text).toString("base64");

/** Minimal fake of the GitHub endpoints GitSignal uses. Override a path to simulate failures. */
export function fakeGitHub(overrides = {}) {
  const root = "https://api.github.com/repos/octo/demo";
  const routes = {
    [root]: () => jsonResponse({
      name: "demo", full_name: "octo/demo", description: "Demo", language: "JavaScript",
      stargazers_count: 3, forks_count: 1, open_issues_count: 0, license: { key: "mit" },
      created_at: "2026-01-01T00:00:00Z", pushed_at: "2026-01-03T00:00:00Z", size: 12, topics: ["ai"],
    }),
    [`${root}/readme`]: () => jsonResponse({ content: base64("# Demo\nHello") }),
    [`${root}/contents`]: () => jsonResponse([
      { name: "tests", type: "dir" }, { name: ".gitignore", type: "file" }, { name: "package.json", type: "file" },
    ]),
    [`${root}/commits?per_page=30`]: () => jsonResponse([
      { commit: { message: "feat: hi\n\nbody", author: { name: "octo", date: "2026-01-03T00:00:00Z" } } },
    ]),
    [`${root}/languages`]: () => jsonResponse({ JavaScript: 100 }),
    [`${root}/contents/package.json`]: () => jsonResponse({
      content: base64(JSON.stringify({ name: "demo", scripts: { a: "b" }, dependencies: { next: "15", zod: "3" }, devDependencies: { vitest: "1" } })),
    }),
    ...Object.fromEntries(Object.entries(overrides).map(([path, handler]) => [root + path, handler])),
  };
  return async (url) => {
    const handler = routes[String(url)];
    return handler ? handler() : jsonResponse({ message: "Not Found" }, { status: 404 });
  };
}
