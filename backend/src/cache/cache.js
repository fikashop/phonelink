'use strict';

// Optional Redis cache layer. PostgreSQL/SQLite remain the source of truth;
// this only accelerates hot reads (auth user rows, latest device locations)
// and rate-limit counters. Everything here is fail-open: when
// PHONELINK_REDIS_URL is unset, or Redis is unreachable/slow, callers fall
// back to the database / in-memory limiter with no behavior change.

const env = require('../config/env');

const PREFIX = 'phonelink:';
const RETRY_AFTER_MS = 30000;

let client = null;
let connecting = null;
let nextRetryAt = 0;

function isEnabled() {
  return Boolean(env.REDIS_URL);
}

async function getClient() {
  if (!isEnabled()) return null;
  if (client && client.isReady) return client;
  if (connecting) return connecting;
  if (Date.now() < nextRetryAt) return null;
  connecting = (async () => {
    try {
      const { createClient } = require('redis');
      const c = createClient({
        url: env.REDIS_URL,
        socket: {
          connectTimeout: 2000,
          reconnectStrategy: (retries) => {
            if (retries > 5) return false;
            return Math.min(retries * 200, 1000);
          },
        },
      });
      c.on('error', (err) => console.error('[redis]', err.message));
      await c.connect();
      client = c;
      console.log('[redis] connected');
      return c;
    } catch (err) {
      console.error('[redis] connect failed, cache bypassed for 30s:', err.message);
      nextRetryAt = Date.now() + RETRY_AFTER_MS;
      return null;
    } finally {
      connecting = null;
    }
  })();
  return connecting;
}

async function getJson(key) {
  const c = await getClient();
  if (!c) return null;
  try {
    const raw = await c.get(PREFIX + key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function mgetJson(keys) {
  const empty = new Array(keys.length).fill(null);
  if (!keys.length) return empty;
  const c = await getClient();
  if (!c) return empty;
  try {
    const raws = await c.mGet(keys.map((k) => PREFIX + k));
    return raws.map((raw) => {
      if (!raw) return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    });
  } catch {
    return empty;
  }
}

async function setJson(key, value, ttlSeconds) {
  const c = await getClient();
  if (!c) return;
  try {
    await c.set(PREFIX + key, JSON.stringify(value), { EX: ttlSeconds });
  } catch {
    // cache write failure: ignore (DB remains authoritative)
  }
}

async function del(...keys) {
  const c = await getClient();
  if (!c || !keys.length) return;
  try {
    await c.del(keys.map((k) => PREFIX + k));
  } catch {
    // ignore
  }
}

// Fixed-window counter for the rate limiter. Returns { count, reset } or
// null when Redis is unavailable (caller falls back to memory).
async function incr(key, ttlSeconds) {
  const c = await getClient();
  if (!c) return null;
  try {
    const fullKey = PREFIX + key;
    const count = await c.incr(fullKey);
    if (count === 1) await c.expire(fullKey, ttlSeconds);
    const pttl = await c.pTTL(fullKey);
    return { count, reset: Date.now() + Math.max(pttl, 0) };
  } catch {
    return null;
  }
}

async function closeCache() {
  try {
    if (client && client.isReady) await client.quit();
  } catch {
    // ignore
  }
  client = null;
  connecting = null;
}

module.exports = { isEnabled, getJson, mgetJson, setJson, del, incr, closeCache };
