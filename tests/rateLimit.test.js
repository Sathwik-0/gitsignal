import { beforeEach, describe, expect, test, vi } from "vitest";
import { enforceRateLimit, getVisitorId, resetMemoryCounters } from "@/lib/rateLimit";
import { jsonResponse } from "./helpers/fixtures";

const HOUR_MS = 3_600_000;
const headers = (ip) => new Headers(ip ? { "x-forwarded-for": ip } : {});
const attempt = (ip = "1.1.1.1") => enforceRateLimit(headers(ip)).then(() => "allowed", (error) => error);
const times = async (n, ip) => {
  const results = [];
  for (let i = 0; i < n; i++) results.push(await attempt(ip));
  return results;
};

beforeEach(() => {
  resetMemoryCounters();
  vi.stubEnv("RATE_LIMIT_PER_HOUR", "");
  vi.stubEnv("KV_REST_API_URL", "");
  vi.stubEnv("KV_REST_API_TOKEN", "");
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
});

describe("visitor identity", () => {
  test("uses the first forwarded address", () => {
    expect(getVisitorId(headers("1.2.3.4, 10.0.0.1"))).toBe("1.2.3.4");
  });

  test("treats one IPv6 network as one visitor, since each device can rotate addresses in it", () => {
    expect(getVisitorId(headers("2001:db8:1:2:aaaa::1"))).toBe(getVisitorId(headers("2001:db8:1:2:ffff:1:2:3")));
    expect(getVisitorId(headers("2001:db8::1"))).not.toBe(getVisitorId(headers("2001:db8:0:1::1")));
  });

  test("reads IPv4 written as IPv6, and copes with no address", () => {
    expect(getVisitorId(headers("::ffff:1.2.3.4"))).toBe("1.2.3.4");
    expect(getVisitorId(headers())).toBe("unknown");
  });
});

describe("without Redis", () => {
  test("allows 5 per hour, then blocks with a reset time", async () => {
    expect(await times(5)).toEqual(Array(5).fill("allowed"));
    const error = await attempt();
    expect(error).toMatchObject({ code: "VISITOR_LIMITED", status: 429 });
    const wait = new Date(error.resetAt).getTime() - Date.now();
    expect(wait).toBeGreaterThan(HOUR_MS - 10_000);
    expect(wait).toBeLessThanOrEqual(HOUR_MS);
  });

  test("counts each visitor separately", async () => {
    await times(6, "1.1.1.1");
    expect(await attempt("2.2.2.2")).toBe("allowed");
  });

  test("starts again after an hour", async () => {
    await times(6);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + HOUR_MS + 1);
    expect(await attempt()).toBe("allowed");
  });

  test("the limit can be changed, and 0 turns it off", async () => {
    vi.stubEnv("RATE_LIMIT_PER_HOUR", "1");
    expect((await times(2))[1].code).toBe("VISITOR_LIMITED");
    vi.stubEnv("RATE_LIMIT_PER_HOUR", "0");
    expect(await attempt()).toBe("allowed");
  });

  test.each(["abc", "-3", "2.5"])("ignores the invalid setting %s", async (value) => {
    vi.stubEnv("RATE_LIMIT_PER_HOUR", value);
    const results = await times(6);
    expect(results[4]).toBe("allowed");
    expect(results[5].code).toBe("VISITOR_LIMITED");
  });
});

describe("with Redis", () => {
  const redisReply = (count, ttl) => async () => jsonResponse([{ result: "OK" }, { result: count }, { result: ttl }]);
  beforeEach(() => {
    vi.stubEnv("KV_REST_API_URL", "https://redis.test");
    vi.stubEnv("KV_REST_API_TOKEN", "redis-secret");
  });

  test("counts in one atomic call and never sends the visitor's address", async () => {
    vi.mocked(fetch).mockImplementation(redisReply(1, HOUR_MS));
    expect(await attempt("9.8.7.6")).toBe("allowed");
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("https://redis.test/multi-exec");
    expect(init.headers.Authorization).toBe("Bearer redis-secret");
    expect(init.body).not.toContain("9.8.7.6");
    expect(JSON.parse(init.body).map(([command]) => command)).toEqual(["SET", "INCR", "PTTL"]);
  });

  test("blocks using Redis's count and time left", async () => {
    vi.mocked(fetch).mockImplementation(redisReply(6, 60_000));
    const error = await attempt();
    expect(error.code).toBe("VISITOR_LIMITED");
    expect(new Date(error.resetAt).getTime() - Date.now()).toBeLessThanOrEqual(60_000);
  });

  test("also accepts Upstash's own variable names", async () => {
    vi.stubEnv("KV_REST_API_URL", "");
    vi.stubEnv("KV_REST_API_TOKEN", "");
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://other.test");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "t");
    vi.mocked(fetch).mockImplementation(redisReply(1, HOUR_MS));
    await attempt();
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("https://other.test/multi-exec");
  });

  test.each([
    ["is down", async () => { throw new TypeError("fetch failed"); }],
    ["rejects the token", async () => jsonResponse({ error: "Unauthorized" }, { status: 401 })],
    ["sends nonsense", async () => jsonResponse({ odd: true })],
  ])("still limits from memory when Redis %s", async (_name, reply) => {
    vi.mocked(fetch).mockImplementation(reply);
    const results = await times(6);
    expect(results[0]).toBe("allowed");
    expect(results[5].code).toBe("VISITOR_LIMITED");
    expect(console.error).toHaveBeenCalled();
  });
});
