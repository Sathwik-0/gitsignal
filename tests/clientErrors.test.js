import { expect, test } from "vitest";
import { describeError } from "@/lib/clientErrors";

test("gives each failure its own title", () => {
  const titles = ["GITHUB_TOKEN_INVALID", "GITHUB_RATE_LIMITED", "REPO_NOT_FOUND", "AI_RATE_LIMITED", "AI_UNAVAILABLE", "VISITOR_LIMITED"]
    .map((code) => describeError({ code, error: "x" }).title);
  expect(new Set(titles).size).toBe(6);
});

test("adds the reset time in the visitor's clock", () => {
  const resetAt = "2026-12-13T12:30:00.000Z";
  const time = new Date(resetAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  expect(describeError({ code: "GITHUB_RATE_LIMITED", error: "Limit used.", resetAt }).message).toContain(time);
});

test("survives an unreadable response", () => {
  expect(describeError(null).title).toBeTruthy();
  expect(describeError(null).message).toBeTruthy();
});
