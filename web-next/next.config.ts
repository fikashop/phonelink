import type { NextConfig } from 'next';

// The console is served by its own Next server (`next start`, port 3000 by
// default) because device routes are dynamic (/devices/[id]/...) and cannot
// be prerendered for a static export. API/WebSocket traffic goes to the
// PhoneLink backend: the browser stays same-origin (src/lib/api.ts) and
// these rewrites proxy /api/* and /ws/* to the backend port from
// BACKEND_PORT (set by scripts/dev.mjs in Preview, default 7842 when the
// console runs standalone via `npm run dev`). afterFiles keeps the /api
// docs page (src/app/api/page.tsx) ahead of the /api/:path* proxy.
// The legacy dashboard in ../web remains served by the backend on :7842
// during the transition.
const backendPort = process.env.BACKEND_PORT || process.env.PHONELINK_PORT || '7842';

const nextConfig: NextConfig = {
  images: { unoptimized: true },
  turbopack: { root: process.cwd() },
  async rewrites() {
    return {
      afterFiles: [
        {
          source: '/api/:path+',
          destination: `http://127.0.0.1:${backendPort}/api/:path*`,
        },
        {
          source: '/ws/:path*',
          destination: `http://127.0.0.1:${backendPort}/ws/:path*`,
        },
      ],
    };
  },
};

export default nextConfig;
