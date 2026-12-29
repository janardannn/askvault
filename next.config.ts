import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // the drivers of the databases find some of their files by themselves
  serverExternalPackages: ["@prisma/adapter-libsql", "@libsql/client", "libsql", "mssql", "tedious", "mariadb", "pg"],
  webpack: (config) => {
    // tables pdf.js asks for when a PDF has Chinese, Japanese or Korean text; served from this site
    config.module.rules.push({ test: /pdfjs-dist[\\/]cmaps[\\/][^\\/]+\.bcmap$/, type: "asset/resource" });
    return config;
  },
};

export default nextConfig;
