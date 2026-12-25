'use strict';

const { sendJson, parseJsonBody } = require('../auth/middleware');
const contactRepo = require('../db/repositories/contactRepo');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    const entries = xff.split(',').map((s) => s.trim()).filter(Boolean);
    if (entries.length) return entries[entries.length - 1];
  }
  return (req.socket && req.socket.remoteAddress) || null;
}

async function handleContactRoutes(req, res, urlPath) {
  if (req.method !== 'POST' || urlPath !== '/api/contact') return false;

  const body = await parseJsonBody(req, 32 * 1024);

  // Honeypot: bots fill the hidden "website" field. Accept silently, store nothing.
  if (String(body.website || '').trim()) {
    sendJson(res, 201, { ok: true, id: null });
    return true;
  }

  const name = String(body.name || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const subject = String(body.subject || '').trim();
  const message = String(body.message || '').trim();
  const source = String(body.source || 'enterprise-site').trim().slice(0, 64) || 'enterprise-site';

  if (name.length < 2 || name.length > 100) {
    sendJson(res, 400, { error: 'Please enter your name (2–100 characters).' });
    return true;
  }
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    sendJson(res, 400, { error: 'Please enter a valid email address.' });
    return true;
  }
  if (subject.length > 140) {
    sendJson(res, 400, { error: 'Subject must be 140 characters or fewer.' });
    return true;
  }
  if (message.length < 10 || message.length > 4000) {
    sendJson(res, 400, { error: 'Please write a message of 10–4000 characters.' });
    return true;
  }

  const created = await contactRepo.createMessage({
    name,
    email,
    subject: subject || null,
    message,
    source,
    ip: clientIp(req),
  });
  sendJson(res, 201, { ok: true, id: created.id });
  return true;
}

module.exports = { handleContactRoutes };
