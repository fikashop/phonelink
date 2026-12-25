'use strict';

const env = require('../config/env');
const { hashPassword, verifyPassword } = require('../auth/password');
const { signJwt } = require('../auth/jwt');
const { sendJson, parseJsonBody, requireAuth, requireJwt, getPrincipal } = require('../auth/middleware');
const usersRepo = require('../db/repositories/usersRepo');

async function handleAuthRoutes(req, res, urlPath) {
  if (req.method === 'POST' && urlPath === '/api/auth/register') {
    if (!env.ALLOW_OPEN_REGISTER) {
      sendJson(res, 403, { error: 'registration is disabled by server policy' });
      return true;
    }
    const body = await parseJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const name = String(body.name || '').trim();
    const password = String(body.password || '');

    if (!email || !email.includes('@')) {
      sendJson(res, 400, { error: 'valid email is required' });
      return true;
    }
    if (email === env.TOP_ADMIN_EMAIL.toLowerCase()) {
      sendJson(res, 403, { error: 'this email is reserved for the top administrator' });
      return true;
    }
    if (password.length < env.MIN_PASSWORD_LENGTH) {
      sendJson(res, 400, { error: `password must be at least ${env.MIN_PASSWORD_LENGTH} characters` });
      return true;
    }
    if (await usersRepo.findByEmail(email)) {
      sendJson(res, 409, { error: 'an account with this email already exists' });
      return true;
    }

    const user = await usersRepo.createUser({
      email,
      name: name || email.split('@')[0],
      passwordHash: hashPassword(password),
      role: 'admin',
    });
    await usersRepo.updateLastLogin(user.id);
    const token = signJwt({ sub: user.id, role: user.role, email: user.email });
    sendJson(res, 201, { user: usersRepo.sanitizeUser(user), token });
    return true;
  }

  if (req.method === 'POST' && urlPath === '/api/auth/login') {
    const body = await parseJsonBody(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const user = await usersRepo.findByEmail(email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      sendJson(res, 401, { error: 'invalid email or password' });
      return true;
    }
    if (!user.is_active) {
      sendJson(res, 403, { error: 'this account has been suspended' });
      return true;
    }
    await usersRepo.updateLastLogin(user.id);
    const token = signJwt({ sub: user.id, role: user.role, email: user.email });
    sendJson(res, 200, {
      user: usersRepo.sanitizeUser(user),
      token,
      isTopAdmin: user.role === 'top_admin',
      email: user.email,
    });
    return true;
  }

  if (req.method === 'GET' && urlPath === '/api/auth/me') {
    const user = await requireAuth(req, res);
    if (!user) return true;
    const principal = getPrincipal(req);
    sendJson(res, 200, {
      ...usersRepo.sanitizeUser(user),
      isTopAdmin: user.role === 'top_admin',
      authType: principal ? principal.authType : 'jwt',
      ...(principal && principal.apiKey
        ? { apiKey: { id: principal.apiKey.id, name: principal.apiKey.name, scopes: principal.scopes } }
        : {}),
    });
    return true;
  }

  if (req.method === 'POST' && urlPath === '/api/auth/change-password') {
    const user = await requireJwt(req, res);
    if (!user) return true;
    const body = await parseJsonBody(req);
    const currentPassword = String(body.currentPassword || '');
    const newPassword = String(body.newPassword || '');
    if (!verifyPassword(currentPassword, user.password_hash)) {
      sendJson(res, 401, { error: 'current password is incorrect' });
      return true;
    }
    if (newPassword.length < env.MIN_PASSWORD_LENGTH) {
      sendJson(res, 400, { error: `new password must be at least ${env.MIN_PASSWORD_LENGTH} characters` });
      return true;
    }
    await usersRepo.updatePassword(user.id, hashPassword(newPassword));
    sendJson(res, 200, { ok: true });
    return true;
  }

  return false;
}

module.exports = { handleAuthRoutes };
