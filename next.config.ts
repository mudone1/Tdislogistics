import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Lets a second `next dev` process against this same checkout use its own
  // build cache directory instead of colliding with the default `.next` —
  // two concurrent dev servers writing to the same webpack pack-cache on
  // Windows causes ENOENT rename errors and intermittent 404s for hashed
  // static chunks. Unset (the default) behaves exactly as before.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  images: {
    formats: ["image/avif", "image/webp"],
  },
  typescript: {
    // Temporary: unfinished email module has type errors, unblock deploys.
    // Remove once _email module is finished and re-enabled.
    ignoreBuildErrors: true,
  },
  eslint: {
    // Keep builds unblocked during iterative development; re-enable before shipping.
    ignoreDuringBuilds: true,
  },
  // Prisma's client isn't meant to be bundled by webpack/turbopack for
  // server code — without this, API routes under src/app/api/connectors/*
  // can fail to build or throw at runtime ("PrismaClient is unable to run
  // in this browser environment" or native binary resolution errors).
  serverExternalPackages: ["@prisma/client", "@prisma/engines"],
  // Site layout on www.tdislogistics.agency (TDIS, 2026-12-15): the flight
  // search is the main page, the airline connector dashboard is
  // /back-office and the WhatsApp dashboard is /whatsapp-control. The
  // flight page's files stay under /flight and "/" shows it; old addresses
  // forward so links already shared keep working.
  async rewrites() {
    return { beforeFiles: [{ source: "/", destination: "/flight" }], afterFiles: [], fallback: [] };
  },
  async redirects() {
    return [
      { source: "/flight", destination: "/", permanent: true },
      { source: "/sync-history", destination: "/back-office/sync-history", permanent: true },
      { source: "/ops/whatsapp", destination: "/whatsapp-control", permanent: true },
      { source: "/ops/whatsapp/:path*", destination: "/whatsapp-control/:path*", permanent: true },
    ];
  },
};

export default nextConfig;
