// @lovable.dev/vite-tanstack-config already includes TanStack Start, React, Tailwind, the @ alias
// and Nitro. Do not add those plugins again: duplicates break the app.
// Hosting target: Vercel and other hosts are detected automatically; NITRO_PRESET overrides it
// (see `build:node`), and Cloudflare is the fallback.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { loadEnv } from "vite";

// The browser needs the public Supabase URL and publishable key. Derive them from the server
// variables so each value is configured only once. Never add a secret to this list.
const env = loadEnv(process.env["NODE_ENV"] ?? "development", process.cwd(), "");
for (const name of ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"]) {
  const value = env[`VITE_${name}`] || env[name];
  if (value) process.env[`VITE_${name}`] = value;
}

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    server: { entry: "server" },
  },
});
