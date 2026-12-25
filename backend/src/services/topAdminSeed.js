'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const env = require('../config/env');
const { hashPassword } = require('../auth/password');
const usersRepo = require('../db/repositories/usersRepo');

async function seedTopAdmin() {
  const email = env.TOP_ADMIN_EMAIL.toLowerCase();
  const existing = await usersRepo.findByEmail(email);

  if (existing) {
    if (env.TOP_ADMIN_PASSWORD) {
      await usersRepo.promoteToTopAdmin(existing.id, hashPassword(env.TOP_ADMIN_PASSWORD));
    } else if (existing.role !== 'top_admin' || !existing.is_active) {
      await usersRepo.promoteToTopAdmin(existing.id, null);
    }
    return await usersRepo.findById(existing.id);
  }

  let initialPassword = env.TOP_ADMIN_PASSWORD;
  let generated = false;
  if (!initialPassword) {
    initialPassword = crypto.randomBytes(12).toString('base64url');
    generated = true;
  }

  const created = await usersRepo.createUser({
    email,
    name: env.TOP_ADMIN_NAME,
    passwordHash: hashPassword(initialPassword),
    role: 'top_admin',
  });

  if (generated && env.DB_PATH !== ':memory:') {
    env.ensureDir(env.DATA_DIR);
    const outFile = path.join(env.DATA_DIR, 'top-admin-bootstrap.txt');
    fs.writeFileSync(
      outFile,
      `Email: ${email}\nInitial Password: ${initialPassword}\nPlease sign in and change this password.\n`,
      { mode: 0o600 },
    );
    console.log(`  [top-admin] seeded ${email} (initial password saved to ${outFile})`);
  } else if (generated) {
    console.log(`  [top-admin] seeded ${email}`);
  } else {
    console.log(`  [top-admin] seeded ${email} from PHONELINK_TOP_ADMIN_PASSWORD`);
  }

  return created;
}

module.exports = { seedTopAdmin };
