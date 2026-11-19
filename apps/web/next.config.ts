import path from "node:path";
import type { NextConfig } from "next";
import { apiUrl } from "./src/lib/api-url";

// Where the NestJS API runs (apps/api). Only the Next server talks to it directly.
const API_URL = apiUrl();

// Where product photos may come from. next/image resizes photos on our server, so it only
// accepts listed hosts: otherwise anyone could use the shop to resize any image on the web.
// (picsum.photos redirects to fastly.picsum.photos: both are needed for the demo photos.
// res.cloudinary.com serves the photos admins upload.)
// `||`, not `??`: the Docker build sets IMAGE_HOSTS to "" when no value is given, and an empty
// list would block every photo.
const IMAGE_HOSTS = (process.env.IMAGE_HOSTS || "res.cloudinary.com,picsum.photos,fastly.picsum.photos,images.unsplash.com")
  .split(",")
  .map((host) => host.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  // The browser tests run a second dev server next to yours; Next needs a build folder per server
  distDir: process.env.NEXT_DIST_DIR || ".next",
  cacheComponents: true,
  partialPrefetching: true,

  // Docker builds set NEXT_OUTPUT=standalone: a self-contained server folder with only the
  // files it needs (see apps/web/Dockerfile). In a monorepo, file tracing must start at the
  // repository root, or the shared package would be left out.
  ...(process.env.NEXT_OUTPUT === "standalone" && {
    output: "standalone" as const,
    outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  }),

  images: {
    remotePatterns: IMAGE_HOSTS.map((hostname) => ({ protocol: "https", hostname })),
  },

  // The browser calls /api/... on THIS site, and Next forwards it to the API. So the browser
  // only ever sees one origin: no CORS preflights, and cookies can stay SameSite=Lax later.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }];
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
