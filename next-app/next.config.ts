import type { NextConfig } from "next";
import { execSync } from "node:child_process";

// Commit đang được build (Hostinger build từ Git) — dùng để sao lưu đúng phiên bản mã nguồn.
function buildCommit() {
  const fromEnv = process.env.BUILD_COMMIT || process.env.GIT_COMMIT || process.env.SOURCE_COMMIT || "";
  if (/^[0-9a-f]{7,40}$/i.test(fromEnv)) return fromEnv;
  try {
    return execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
}

const nextConfig: NextConfig = {
  env: { BUILD_COMMIT: buildCommit() },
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
          // Bắt trình duyệt luôn dùng HTTPS (1 năm). Trình duyệt bỏ qua header này khi truy cập qua HTTP,
          // nên không ảnh hưởng chạy thử ở máy. includeSubDomains chỉ áp cho *.quanly.tdw.com.vn.
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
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
