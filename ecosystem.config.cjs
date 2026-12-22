// PM2 process definitions for the VPS deployment.
//   pm2 start ecosystem.config.cjs
//   pm2 save && pm2 startup   (then run the printed sudo command once)
//
// Both apps read configuration from the project-root .env:
// backend via --env-file (and env.js loadEnvFile fallback), web via
// same-origin requests through Caddy (no NEXT_PUBLIC_* needed).

module.exports = {
  apps: [
    {
      name: 'phonelink',
      script: 'server.js',
      cwd: './backend',
      interpreter: 'node',
      interpreter_args: '--env-file=../.env',
      autorestart: true,
      max_restarts: 10,
      restart_delay: 3000,
      env: {
        NODE_ENV: 'production',
      },
    },
    {
      name: 'phonelink-web',
      script: './node_modules/next/dist/bin/next',
      cwd: './web-next',
      interpreter: 'node',
      args: 'start -H 127.0.0.1 -p 4173',
      autorestart: true,
      max_restarts: 10,
      restart_delay: 3000,
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
