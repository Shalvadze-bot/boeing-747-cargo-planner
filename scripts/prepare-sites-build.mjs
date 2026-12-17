#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const index = path.join(dist, "client", "index.html");
const worker = path.join(root, "worker", "index.js");
const hosting = path.join(root, ".openai", "hosting.json");

for (const file of [index, worker, hosting]) {
  if (!existsSync(file)) throw new Error("Missing Sites build input: " + file);
}

mkdirSync(path.join(dist, "server"), { recursive: true });
mkdirSync(path.join(dist, ".openai"), { recursive: true });
await build({ entryPoints: [worker], outfile: path.join(dist, "server", "index.js"),
  format: "esm", bundle: true, platform: "neutral", logLevel: "warning" });
copyFileSync(hosting, path.join(dist, ".openai", "hosting.json"));

console.log("Prepared Sites build: dist/server/index.js and dist/.openai/hosting.json");

// Self-contained classic worker. esbuild keeps dynamic entry initialization
// deferred until acceptWorkerProfile has verified the session. No extra fetches.
await build({
  entryPoints:[path.join(root,'src/profiles/profile-worker.mjs')],
  outfile:path.join(dist,'client/assets/cargo-calculation-v1.js'),
  bundle:true,format:'iife',platform:'browser',target:'safari15',minify:true,
  define:{'import.meta.env':JSON.stringify({PROD:true,BASE_URL:'/'})},
});
