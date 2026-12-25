'use strict';

const crypto = require('crypto');
const { getDb } = require('../database');

async function createMessage({ name, email, subject = null, message, source = 'enterprise-site', ip = null }) {
  const id = crypto.randomUUID();
  const createdAt = Date.now();
  await getDb()
    .prepare(
      `INSERT INTO contact_messages (id, name, email, subject, message, source, ip, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, name, email, subject, message, source, ip, createdAt);
  return { id, createdAt };
}

async function findById(id) {
  return await getDb().prepare('SELECT * FROM contact_messages WHERE id = ?').get(id) || null;
}

module.exports = { createMessage, findById };
