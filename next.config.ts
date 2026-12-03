import type { NextConfig } from "next";
import { getSecurityHeaders } from "./src/lib/security/headers";

const nextConfig: NextConfig = {
  /* config options here */
  images: {
    // Bypass /_next/image so Hobby plan image-transformation limits (HTTP 402) never break crests or stadiums
    unoptimized: true,
    formats: ["image/avif", "image/webp"],
    qualities: [75, 95],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.googleusercontent.com",
      },
      {
        protocol: "https",
        hostname: "www.bdfutbol.com",
      },
      {
        protocol: "https",
        hostname: "*.supabase.co",
      },
      {
        protocol: "https",
        hostname: "*.espncdn.com",
      },
      {
        protocol: "https",
        hostname: "a.espncdn.com",
      },
      {
        protocol: "https",
        hostname: "images.fotmob.com",
      },
      {
        protocol: "https",
        hostname: "*.fotmob.com",
      },
      {
        protocol: "https",
        hostname: "media.api-sports.io",
      },
      {
        protocol: "https",
        hostname: "imagecache.365scores.com",
      },
      {
        protocol: "https",
        hostname: "flagcdn.com",
      },
    ],
  },
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    return [
      {
        // Apply defense-in-depth security headers to all application routes
        source: "/(.*)",
        headers: getSecurityHeaders().map((h) => ({ key: h.key, value: h.value })),
      },
      {
        // The worker must never be served stale, or fixes would not reach installed apps.
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
  async redirects() {
    return [
      {
        source: "/juegos/who-are-ya",
        destination: "/juegos/quien-es",
        permanent: true,
      },
      {
        source: "/juegos/mayor-menor",
        destination: "/juegos/mas-o-menos",
        permanent: true,
      },
    ];
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "4mb",
    },
  },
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
