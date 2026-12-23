import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  serverExternalPackages: ["pdfkit", "exceljs", "bcryptjs"],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
