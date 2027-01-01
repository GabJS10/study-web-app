import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Solo en desarrollo con el AWS Emulator: ver paraNavegador() en lib/storage.ts.
  async rewrites() {
    const endpoint = process.env.AWS_ENDPOINT_URL;
    return endpoint ? [{ source: "/_s3/:path*", destination: `${endpoint}/:path*` }] : [];
  },
  // «Repaso» pasó a llamarse Recordar; la consulta (?subject_id=) se conserva.
  async redirects() {
    return [
      { source: "/app/repaso", destination: "/app/recordar", permanent: false },
      // Pantallas retiradas (docs/plan-lectores.md, fase 6).
      { source: "/app/agenda", destination: "/app", permanent: false },
      { source: "/app/documentos", destination: "/app", permanent: false },
    ];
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
