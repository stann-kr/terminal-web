import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import { HTML_LIMITED_BOT_UA_RE } from "next/dist/shared/lib/router/utils/html-bots";

// Local dev and previews read the live D1 (wrangler.toml `remote = true`). CI (GitHub Actions, Workers
// Builds) has no interactive Cloudflare login, so builds there use the local D1 simulation instead.
initOpenNextCloudflareForDev({ remoteBindings: !process.env.CI && !process.env.WORKERS_CI });

const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "img-src 'self' data: blob: https:",
      // Teaser videos are served from the public media bucket.
      "media-src 'self' data: blob: https://media.stann.kr",
      "font-src 'self' data:",
      // React/Turbopack development modules need eval; production stays strict.
      // Cloudflare Web Analytics (auto-injected on the stann.kr zone) loads its beacon from
      // static.cloudflareinsights.com and reports page views to cloudflareinsights.com.
      `script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
      "style-src 'self' 'unsafe-inline'",
      "connect-src 'self' https://cloudflareinsights.com",
      "worker-src 'self' blob:",
    ].join("; "),
  },
  // Browsers that have reached the site once over https never try http for it again (this host
  // only: other stann.kr sites are not bound). Ignored on the http local dev server.
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Permissions-Policy",
    value: "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: false,
  // Link-preview bots read the title and description from <head>, so they get blocking metadata.
  // Next's list leaves out the KakaoTalk and Telegram scrapers, where TERMINAL links are shared.
  htmlLimitedBots: new RegExp(`${HTML_LIMITED_BOT_UA_RE.source}|kakaotalk-scrap|TelegramBot`, "i"),
  // The dev server blocks its own scripts for any other host, so a preview opened at another address
  // (the Tailscale IP) never hydrates. List extra hosts in DEV_ORIGINS, comma-separated.
  allowedDevOrigins: ['127.0.0.1', ...(process.env.DEV_ORIGINS?.split(',').map((host: string) => host.trim()).filter(Boolean) ?? [])],
  poweredByHeader: false,
  images: {
    unoptimized: true,
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
