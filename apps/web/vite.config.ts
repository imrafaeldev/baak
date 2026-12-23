import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// `baak serve` listens here; the dev server proxies the API to it.
const api = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.BAAK_API ?? "http://127.0.0.1:7420";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // service worker próprio (src/sw.ts): rede primeiro para /api e /live, com a data em que a cópia foi guardada
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      injectRegister: "auto",
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        // offline vale o latin normal de cada fonte; itálico e latin-ext vêm do servidor quando o texto pede
        globIgnores: ["**/*-latin-ext-*.woff2", "**/*-italic-*.woff2"],
        rollupFormat: "iife",
      },
      manifest: {
        // one static manifest serves both interface languages: the name is the product name and the description
        // is bilingual; every screen of the installed app follows the chosen locale
        name: "baak",
        short_name: "baak",
        description: "Grafo de conhecimento dos agentes · Agents' knowledge graph: graph, canvases, Changes, work items.",
        theme_color: "#0f141d",
        background_color: "#0f141d",
        display: "standalone",
        start_url: "/",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
    }),
  ],
  server: { host: true, proxy: { "/api/bootstrap": { target: api, changeOrigin: true }, "/api": api, "/live": api } },
  clearScreen: false,
});
