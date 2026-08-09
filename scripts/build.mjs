import { cp, mkdir, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(root, "dist");
const files = [
  "index.html",
  "styles.css",
  "app.js",
  "config.js",
  "firebase-client.js",
  "profile.js",
  "chat-service.js",
  "notifications.js",
  "translation-core.js",
  "manifest.webmanifest",
  "sw.js",
  "assets"
];

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

for (const file of files) {
  await cp(resolve(root, file), resolve(output, file), { recursive: true });
}

await build({
  entryPoints: [resolve(root, "media-upload-source.js")],
  outfile: resolve(output, "media-upload.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  minify: true,
  target: ["es2022"]
});

console.log("Built DIMS into dist/.");
