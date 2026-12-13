import { beforeEach, describe, expect, test, vi } from "vitest";
import { fetchRepoData, parseRepoUrl } from "@/lib/github";
import { fakeGitHub, jsonResponse } from "./helpers/fixtures";

const useGitHub = (overrides) => vi.mocked(fetch).mockImplementation(fakeGitHub(overrides));
const failure = () => fetchRepoData("octo", "demo").catch((e) => e);

describe("parseRepoUrl", () => {
  test.each([
    "https://github.com/octo/demo",
    "http://www.github.com/octo/demo/",
    "github.com/octo/demo.git",
    "https://github.com/octo/demo.git/",
    "https://github.com/octo/demo?tab=readme-ov-file",
    "https://github.com/octo/demo#setup",
    "  https://github.com/octo/demo/tree/main/lib  ",
  ])("reads owner and repo from %s", (url) => {
    expect(parseRepoUrl(url)).toEqual({ owner: "octo", repo: "demo" });
  });

  test("keeps dots in names such as next.js", () => {
    expect(parseRepoUrl("https://github.com/vercel/next.js")).toEqual({ owner: "vercel", repo: "next.js" });
  });

  test.each(["", "hello", "https://gitlab.com/a/b", "https://evil.com/github.com/a/b", "https://notgithub.com/a/b", "https://github.com/octo", "https://github.com/octo/.."])(
    "rejects %s", (url) => {
      expect(() => parseRepoUrl(url)).toThrow(expect.objectContaining({ code: "INVALID_URL", status: 400 }));
    });
});

describe("fetchRepoData", () => {
  beforeEach(() => {
    useGitHub();
  });

  test("collects repo details and counts only real dependencies", async () => {
    const data = await fetchRepoData("octo", "demo");
    expect(data.repoInfo.fullName).toBe("octo/demo");
    expect(data.readme).toBe("# Demo\nHello");
    expect(data.commits).toEqual([{ message: "feat: hi", date: "2026-01-03T00:00:00Z", author: "octo" }]);
    expect(data.testSignals).toEqual(["📁 tests"]);
    expect(data.dependencyFileName).toBe("package.json");
    expect(data.dependencyCount).toBe(3);
  });

  test("makes 6 GitHub calls, and 5 when there is no dependency file", async () => {
    await fetchRepoData("octo", "demo");
    expect(fetch).toHaveBeenCalledTimes(6);
    vi.mocked(fetch).mockClear();
    useGitHub({ "/contents": () => jsonResponse([{ name: "a.txt", type: "file" }]) });
    await fetchRepoData("octo", "demo");
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  test("sends the token and API version", async () => {
    vi.stubEnv("GITHUB_TOKEN", "test-token");
    await fetchRepoData("octo", "demo");
    const { headers } = vi.mocked(fetch).mock.calls[0][1];
    expect(headers.Authorization).toBe("Bearer test-token");
    expect(headers["X-GitHub-Api-Version"]).toBe("2026-03-10");
  });

  test("treats a missing README as missing, not as an error", async () => {
    useGitHub({ "/readme": () => jsonResponse({}, { status: 404 }) });
    expect((await fetchRepoData("octo", "demo")).redFlags).toContain("No README");
  });

  test("reports a rejected token", async () => {
    useGitHub({ "": () => jsonResponse({ message: "Bad credentials" }, { status: 401 }) });
    expect(await failure()).toMatchObject({ code: "GITHUB_TOKEN_INVALID", status: 503 });
  });

  test("reports a missing or private repo", async () => {
    useGitHub({ "": () => jsonResponse({}, { status: 404 }) });
    expect(await failure()).toMatchObject({ code: "REPO_NOT_FOUND", status: 404 });
  });

  test("reports the hourly limit with its reset time", async () => {
    useGitHub({ "": () => jsonResponse({}, { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1800000000" } }) });
    expect(await failure()).toMatchObject({ code: "GITHUB_RATE_LIMITED", status: 429, resetAt: new Date(1800000000000).toISOString() });
  });

  test("reports a secondary limit using retry-after", async () => {
    useGitHub({ "": () => jsonResponse({}, { status: 429, headers: { "retry-after": "60" } }) });
    const error = await failure();
    expect(error.code).toBe("GITHUB_RATE_LIMITED");
    expect(new Date(error.resetAt).getTime()).toBeGreaterThan(Date.now() + 50_000);
  });

  test("does not call a plain 403 a rate limit", async () => {
    useGitHub({ "": () => jsonResponse({ message: "Forbidden" }, { status: 403, headers: { "x-ratelimit-remaining": "50" } }) });
    expect((await failure()).code).toBe("GITHUB_FORBIDDEN");
  });

  test("fails instead of reporting 'No README' when a later call hits the limit", async () => {
    useGitHub({ "/readme": () => jsonResponse({}, { status: 403, headers: { "x-ratelimit-remaining": "0" } }) });
    expect((await failure()).code).toBe("GITHUB_RATE_LIMITED");
  });

  test("reports GitHub outages and network failures", async () => {
    useGitHub({ "": () => jsonResponse({}, { status: 502 }) });
    expect((await failure()).code).toBe("GITHUB_UNAVAILABLE");
    vi.mocked(fetch).mockRejectedValue(new TypeError("fetch failed"));
    expect((await failure()).code).toBe("GITHUB_UNAVAILABLE");
  });

  test("reports an empty repo", async () => {
    useGitHub({
      "/contents": () => jsonResponse({}, { status: 404 }),
      "/commits?per_page=30": () => jsonResponse({ message: "Git Repository is empty." }, { status: 409 }),
    });
    expect((await failure()).code).toBe("REPO_EMPTY");
  });
});
