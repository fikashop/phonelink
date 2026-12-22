import type { NextConfig } from 'next';

// The console is served by its own Next server (`next start`, port 3000 by
// default) because device routes are dynamic (/devices/[id]/...) and cannot
// be prerendered for a static export. API/WebSocket traffic goes to the
// PhoneLink backend, whose origin is derived at runtime in src/lib/api.ts.
// The legacy dashboard in ../web remains served by the backend on :7842
// during the transition.
const nextConfig: NextConfig = {
  images: { unoptimized: true },
  turbopack: { root: process.cwd() },
};

export default nextConfig;
