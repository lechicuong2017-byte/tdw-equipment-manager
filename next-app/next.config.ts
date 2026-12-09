import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  webpack(config, { isServer }) {
    // Keep the Node PDF reader native; the browser's worker URL must still be bundled.
    if (isServer) {
      config.externals = [
        ...config.externals,
        (
          { request }: { request?: string },
          callback: (error?: Error | null, result?: string) => void,
        ) => {
          if (request === "pdfjs-dist/legacy/build/pdf.mjs")
            callback(null, `import ${request}`);
          else callback();
        },
      ];
    }
    return config;
  },
  outputFileTracingIncludes: {
    "/setup": ["./db/*.sql"],
    "/api/**": ["./public/fonts/*.ttf"],
    "/vehicles": [
      "./node_modules/pdfjs-dist/legacy/build/*.mjs",
      "./node_modules/@napi-rs/canvas*/**/*",
    ],
  },
  poweredByHeader: false,
  // Chạy bằng "node .next/standalone/server.js" trên Hostinger (gói gọn node_modules cần thiết)
  output: "standalone",
  serverExternalPackages: ["mysql2", "bcryptjs", "nodemailer", "exceljs"],
  experimental: {
    serverActions: {
      bodySizeLimit: "30mb",
    },
    typedEnv: true,
    // Hosting chia sẻ (Hostinger) giới hạn ~120 tiến trình/luồng: không để build mở hàng chục worker
    cpus: Number(process.env.NEXT_BUILD_CPUS || 2),
    workerThreads: false,
    staticGenerationMaxConcurrency: 2,
    staticGenerationMinPagesPerWorker: 100,
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
