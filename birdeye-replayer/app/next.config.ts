import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // API answers may be private (APP_ACCESS_KEY), and the page reads them fresh anyway: no cache keeps them.
  headers: async () => [{ source: "/api/:path*", headers: [{ key: "Cache-Control", value: "private, no-store" }] }],
  agentRules: false, // `next dev` writes AGENTS.md and CLAUDE.md into the folder otherwise
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
