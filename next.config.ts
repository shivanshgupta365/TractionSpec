import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["better-sqlite3", "keytar"],
  experimental: { serverActions: { bodySizeLimit: "20mb" } },
  outputFileTracingRoot: path.join(__dirname),
  outputFileTracingExcludes: {
    "*": [
      "./data/**/*",
      "./release/**/*",
      "./output/**/*",
      "./playwright-report/**/*",
      "./test-results/**/*",
    ],
  },
  allowedDevOrigins: ["localhost", "127.0.0.1"],
};

export default nextConfig;
