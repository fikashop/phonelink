// FikaStudio Preview launcher (see root package.json "dev").
//
// Runtime allocates exactly one port ($PORT) for the frontend. This
// launcher derives the backend port as $PORT + 1 (override with
// BACKEND_PORT), spawns the relay backend on it, then spawns the Next.js
// console on $PORT. The console reaches the backend through the
// env-driven rewrites in web-next/next.config.ts (/api/*, /ws/* ->
// 127.0.0.1:$BACKEND_PORT), so the browser only ever talks to $PORT.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const frontendPort = Number(process.env.PORT) || 4100;
const backendPort = Number(process.env.BACKEND_PORT) || frontendPort + 1;

const children = new Set();
let shuttingDown = false;

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      // already gone
    }
  }
  // Next/backend normally die on SIGTERM; force-exit if a child hangs.
  setTimeout(() => process.exit(code), 3000).unref();
  process.exit(code);
}

function launch(name, command, args, options) {
  const child = spawn(command, args, { stdio: 'inherit', ...options });
  children.add(child);
  child.on('error', (err) => {
    console.error(`[dev] ${name} failed to start: ${err.message}`);
    shutdown(1);
  });
  child.on('exit', (code, signal) => {
    children.delete(child);
    if (shuttingDown) return;
    if (signal) {
      console.error(`[dev] ${name} stopped by ${signal}`);
      shutdown(1);
      return;
    }
    if (code !== 0) {
      console.error(`[dev] ${name} exited with code ${code}`);
      shutdown(code ?? 1);
      return;
    }
    shutdown(0);
  });
  return child;
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log(`[dev] backend (relay) on port ${backendPort}`);
launch('backend', process.execPath, ['server.js', String(backendPort)], {
  cwd: path.join(rootDir, 'backend'),
  env: {
    ...process.env,
    PHONELINK_PORT: String(backendPort),
    BACKEND_PORT: String(backendPort),
    // Frontend-on-$PORT mode: the backend must not proxy page requests
    // to a Next console (PHONELINK_WEB_PROXY takeover is for the PM2 /
    // production deployment in ecosystem.config.cjs, not Preview).
    PHONELINK_WEB_PROXY: '',
  },
});

console.log(`[dev] frontend (web-next) on port ${frontendPort}`);
launch('frontend', 'npm', ['--prefix', 'web-next', 'run', 'dev'], {
  cwd: rootDir,
  env: {
    ...process.env,
    PORT: String(frontendPort),
    BACKEND_PORT: String(backendPort),
  },
});
