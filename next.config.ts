import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["pg", "bullmq", "ioredis", "web-push"],
  distDir: process.env.WAYVAYA_BUILD_DIR || ".next",
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "i.12go.co" },
      { protocol: "https", hostname: "www.petitfute.com" },
      { protocol: "https", hostname: "cdn.kimkim.com" },
      { protocol: "https", hostname: "www.asiaodysseytravel.com" },
      { protocol: "https", hostname: "lp-cms-production.imgix.net" },
      { protocol: "https", hostname: "www.gettyimages.com" },
      { protocol: "https", hostname: "imgs.search.brave.com" },
      { protocol: "https", hostname: "picsum.photos" },
      { protocol: "https", hostname: "images.unsplash.com" },
    ],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(self)",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
