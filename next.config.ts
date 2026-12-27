import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  webpack: (config) => {
    // tables pdf.js asks for when a PDF has Chinese, Japanese or Korean text; served from this site
    config.module.rules.push({ test: /pdfjs-dist[\\/]cmaps[\\/][^\\/]+\.bcmap$/, type: "asset/resource" });
    return config;
  },
};

export default nextConfig;
