import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The dev badge sits on top of the sidebar and the mobile tab bar.
  devIndicators: false,
  // Lets a second instance (the Playwright run) build beside a running `next dev`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
};

export default nextConfig;
