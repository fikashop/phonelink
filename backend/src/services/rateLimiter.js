'use strict';

// Fixed-window rate limiter keyed by (ip, route). Uses Redis counters when
// PHONELINK_REDIS_URL is configured (shared across processes, survives
// restarts); otherwise falls back to this in-memory map.
const cache = require('../cache/cache');

const WINDOW_MS = 60 * 1000;

const records = new Map();

function keyOf(ip, route) {
  return `${ip}|${route}`;
}

function now() {
  return Date.now();
}

function prune() {
  const t = now();
  for (const [k, v] of records.entries()) {
    if (t - v.windowStart > WINDOW_MS) records.delete(k);
  }
}

// Run prune occasionally so long-lived maps don't grow unbounded.
setInterval(prune, 5 * WINDOW_MS);
prune();

async function check(ip, route, limit) {
  if (!limit || limit <= 0) return { allowed: true, remaining: 0, reset: 0 };
  const k = keyOf(ip, route);
  if (cache.isEnabled()) {
    const r = await cache.incr(`rl:${k}`, Math.ceil(WINDOW_MS / 1000));
    if (r) {
      return {
        allowed: r.count <= limit,
        remaining: Math.max(0, limit - r.count),
        reset: r.reset,
      };
    }
    // Redis unavailable: fall through to the in-memory limiter.
  }
  let rec = records.get(k);
  const t = now();
  if (!rec || t - rec.windowStart > WINDOW_MS) {
    rec = { windowStart: t, count: 0 };
    records.set(k, rec);
  }
  rec.count += 1;
  const remaining = Math.max(0, limit - rec.count);
  return {
    allowed: rec.count <= limit,
    remaining,
    reset: rec.windowStart + WINDOW_MS,
  };
}

module.exports = { check };
