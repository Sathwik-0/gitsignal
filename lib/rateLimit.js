import { createHmac } from "node:crypto";
import { REDIS_TIMEOUT_MS, VISITOR_LIMIT_WINDOW_MS, getVisitorLimit } from "./config";
import { AppError } from "./errors";

// Vercel runs several copies of the app, so only Redis gives an exact count. Without it
// (or if it's down) each copy counts in its own memory: looser, but the site keeps working.
const memoryCounters = new Map();

export const resetMemoryCounters = () => memoryCounters.clear();

function getRedisConfig() {
  // Vercel's Upstash integration sets the KV_ names; Upstash's own dashboard uses the others.
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

export const isRedisConfigured = () => getRedisConfig() !== null;

/** First four groups of an IPv6 address: the part that identifies a home or office network. */
function getIPv6Network(address) {
  const [head, tail] = address.split("::");
  const headGroups = head ? head.split(":") : [];
  const tailGroups = tail ? tail.split(":") : [];
  const zeros = Array(Math.max(0, 8 - headGroups.length - tailGroups.length)).fill("0");
  return [...headGroups, ...zeros, ...tailGroups].slice(0, 4).join(":").toLowerCase();
}

/** Vercel overwrites x-forwarded-for, so visitors can't fake it. */
export function getVisitorId(headers) {
  const address = headers.get("x-forwarded-for")?.split(",")[0].trim();
  if (!address) return "unknown";
  if (address.includes(".")) return address.split(":").at(-1); // IPv4, or IPv4 written as ::ffff:1.2.3.4
  return getIPv6Network(address);
}

/** Adds one to the visitor's count. The window starts at their first report. */
async function countInRedis({ url, token }, visitorId) {
  // Keyed hash, so the database never holds anyone's IP address.
  const visitorHash = createHmac("sha256", token).update(visitorId).digest("hex").slice(0, 32);
  const key = `gitsignal:reports:${visitorHash}`;
  const response = await fetch(`${url}/multi-exec`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify([
      ["SET", key, "0", "PX", String(VISITOR_LIMIT_WINDOW_MS), "NX"],
      ["INCR", key],
      ["PTTL", key],
    ]),
    cache: "no-store",
    signal: AbortSignal.timeout(REDIS_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Redis answered ${response.status}`);

  const results = await response.json();
  const count = results?.[1]?.result;
  const msLeft = results?.[2]?.result;
  if (!Number.isInteger(count) || !Number.isInteger(msLeft)) throw new Error("Redis sent an unexpected answer");
  return { count, resetAt: Date.now() + Math.max(0, msLeft) };
}

function countInMemory(visitorId) {
  const now = Date.now();
  for (const [id, entry] of memoryCounters) {
    if (entry.resetAt <= now) memoryCounters.delete(id);
  }
  const previous = memoryCounters.get(visitorId) ?? { count: 0, resetAt: now + VISITOR_LIMIT_WINDOW_MS };
  const next = { ...previous, count: previous.count + 1 };
  memoryCounters.set(visitorId, next);
  return next;
}

async function countReport(visitorId) {
  const redis = getRedisConfig();
  if (!redis) return countInMemory(visitorId);
  try {
    return await countInRedis(redis, visitorId);
  } catch (error) {
    console.error("[GitSignal] Visitor limit is using memory because Redis failed:", error.message);
    return countInMemory(visitorId);
  }
}

/** Counts this report and throws VISITOR_LIMITED once the visitor is over the hourly limit. */
export async function enforceRateLimit(headers) {
  const limit = getVisitorLimit();
  if (limit === 0) return;

  const { count, resetAt } = await countReport(getVisitorId(headers));
  if (count > limit) throw new AppError("VISITOR_LIMITED", { resetAt: new Date(resetAt).toISOString() });
}
