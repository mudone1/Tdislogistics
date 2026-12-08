import type { NextConfig } from "next";

// Skyline reuses a few pure, dependency-free modules from the TDIS Corporate
// Website (airport aliases, fare-class rules, flight types) through the
// `@shared/*` path alias. externalDir lets Next compile those files, which
// live outside this app's folder.
const nextConfig: NextConfig = {
  reactStrictMode: true,
  experimental: { externalDir: true },
  poweredByHeader: false,
};

export default nextConfig;
