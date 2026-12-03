#!/usr/bin/env node
/* Patches @react-native/gradle-plugin to use a Gradle 9 compatible
 * foojay toolchain resolver (RN 0.85 pins 0.5.0, which crashes on Gradle 9).
 * Run after `npm install` / `npx expo prebuild`. Wired into package.json "postinstall". */

const fs = require('node:fs');
const path = require('node:path');

const file = path.join(__dirname, '..', 'node_modules', '@react-native', 'gradle-plugin', 'settings.gradle.kts');
if (!fs.existsSync(file)) {
  process.exit(0);
}

let content = fs.readFileSync(file, 'utf8');
if (/version\("1\.0\.0"\)/.test(content)) {
  console.log('[patch-rn-gradle] already patched');
  process.exit(0);
}

content = content.replace(
  /plugins \{ id\("org\.gradle\.toolchains\.foojay-resolver-convention"\)\.version\("[^"]+"\) \}/,
  'plugins { id("org.gradle.toolchains.foojay-resolver-convention").version("1.0.0") }',
);
fs.writeFileSync(file, content);
console.log('[patch-rn-gradle] foojay-resolver-convention bumped to 1.0.0 (Gradle 9 compatible)');
