import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pdfkit", "exceljs", "bcryptjs"],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
