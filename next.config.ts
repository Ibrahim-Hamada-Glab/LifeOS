import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@libsql/client", "libsql"],
  // Read or loaded by a path built at runtime, so Next.js cannot find them by itself.
  outputFileTracingIncludes: {
    "/**": ["./drizzle/**/*", "./node_modules/@libsql/linux-x64-gnu/**/*"],
  },
};

export default nextConfig;
