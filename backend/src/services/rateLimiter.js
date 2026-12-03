'use strict';

// Simple fixed-window rate limiter keyed by (ip, route).
// Intended for single-node deployments behind nginx; scale to Redis for multi-node.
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

function check(ip, route, limit) {
  if (!limit || limit <= 0) return { allowed: true, remaining: 0, reset: 0 };
  const k = keyOf(ip, route);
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
