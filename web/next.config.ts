import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Solo en desarrollo con el AWS Emulator: ver paraNavegador() en lib/storage.ts.
  async rewrites() {
    const endpoint = process.env.AWS_ENDPOINT_URL;
    return endpoint ? [{ source: "/_s3/:path*", destination: `${endpoint}/:path*` }] : [];
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
