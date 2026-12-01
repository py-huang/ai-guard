import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: [
    "trycloudflare.com",
    "*.trycloudflare.com",
  ],
  devIndicators: false,
  typescript: {
    ignoreBuildErrors: true,
  },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "same-origin" },
          // Voice features need the microphone; everything else is switched off.
          { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=(), payment=()" },
        ],
      },
      {
        source: "/demo",
        headers: [{ key: "X-Frame-Options", value: "DENY" }],
      },
      {
        // Files in public/ are not content-hashed, so Next defaults them to `max-age=0` and the
        // browser re-checks each one on every visit (about a hundred icons, each a round trip
        // through the tunnel). A day of caching, then a quiet refresh in the background.
        source: "/:all*(svg|ttf)",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
    ];
  },
};

export default nextConfig;
