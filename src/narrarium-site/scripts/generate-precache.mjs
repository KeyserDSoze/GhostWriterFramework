import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const siteRoot = fileURLToPath(new URL("..", import.meta.url));
const distRoot = path.join(siteRoot, process.env.NARRARIUM_E2E_BUILD === "1" ? "dist-e2e" : "dist");
const pkg = JSON.parse(await readFile(path.join(siteRoot, "package.json"), "utf8"));

async function filesBelow(directory, prefix = "") {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) files.push(...await filesBelow(path.join(directory, entry.name), relative));
    else if (!relative.startsWith(".vite/") && !relative.endsWith(".map") && !["sw.js", "precache-manifest.js"].includes(relative)) files.push(relative);
  }
  return files;
}

const assets = (await filesBelow(distRoot)).sort();
const manifest = JSON.parse(await readFile(path.join(distRoot, ".vite", "manifest.json"), "utf8"));
const sourceKeys = ["index.html", "src/pages/public/PublicBasics.tsx", "src/pages/public/PublicDocs.tsx", "src/pages/public/McpPage.tsx"];
const shellModuleAssets = new Set();
function addManifestEntry(key, target = shellModuleAssets) {
  const entry = manifest[key];
  if (!entry || target.has(entry.file)) return;
  target.add(entry.file);
  for (const file of [...(entry.css ?? []), ...(entry.assets ?? [])]) target.add(file);
  for (const dependency of entry.imports ?? []) addManifestEntry(dependency, target);
}
for (const source of sourceKeys) {
  const expectedName = path.basename(source, path.extname(source));
  // The exact key first: the other HTML entries (the sign-in return pages) are entries too, and Vite sorts the keys.
  const key = manifest[source] ? source : Object.keys(manifest).find((candidate) => manifest[candidate].src === source || (source === "index.html" ? manifest[candidate].isEntry : manifest[candidate].name === expectedName));
  if (!key) throw new Error(`Precache manifest entry not found for ${source}.`);
  addManifestEntry(key);
}
// The text of each document is a chunk of its own, imported when the document is opened: they are precached with the docs route, so that the
// documentation works offline as it did when every text was inside the docs chunk.
for (const [key, entry] of Object.entries(manifest)) {
  if ((entry.src ?? key).endsWith(".md?raw")) addManifestEntry(key);
}
// The page that checks for a new version, and moves to it, is a chunk of the entry's own: an installed release must hold it, or a page served from the cache of a release that the site has left
// cannot even learn that there is a newer one (its chunk is gone from the site) and ends in the stale dialog for good (#133). It is in the precache, and the install waits for it.
const managerAssets = new Set();
const managerKey = Object.keys(manifest).find((candidate) => manifest[candidate].src === "src/pwaManager.ts");
if (!managerKey) throw new Error("The chunk with the checks for a new version (src/pwaManager.ts) was not found in the Vite manifest.");
addManifestEntry(managerKey, managerAssets);
for (const file of managerAssets) shellModuleAssets.add(file);
const shellAssets = [
  "index.html",
  "404.html",
  "app/index.html",
  "app/books/index.html",
  "app/patch-notes/index.html",
  "login/index.html",
  "docs/index.html",
  "mcp/index.html",
  "privacy/index.html",
  "terms/index.html",
  "site.webmanifest",
  ...assets.filter((asset) => /^(?:docs|mcp|privacy|terms)\/(?:.*\/)?index\.html$/.test(asset)),
  ...assets.filter((asset) => /^(?:favicon|apple-touch-icon|android-chrome-)/.test(asset)),
  ...shellModuleAssets,
].filter((asset, index, list) => assets.includes(asset) && list.indexOf(asset) === index);
const appShellAssets = new Set();
// With the shell, the loaders of the other pages of the app (src/routes/appPages.ts), which the router asks for together with it: every page beyond
// the first one is opened through them, so the installed app keeps them where the runtime cache cannot push them out.
for (const source of ["src/routes/AuthProvidersRoute.tsx", "src/routes/AppShellRoute.tsx", "src/pages/BooksPage.tsx", "src/routes/appPages.ts"]) {
  const expectedName = path.basename(source, path.extname(source));
  const key = Object.keys(manifest).find((candidate) => candidate === source || manifest[candidate].src === source || manifest[candidate].name === expectedName);
  if (!key) throw new Error(`App-shell manifest entry not found for ${source}.`);
  addManifestEntry(key, appShellAssets);
}
for (const asset of shellAssets) appShellAssets.delete(asset);
const optionalAssets = assets.filter((asset) => asset.startsWith("assets/") && !shellAssets.includes(asset) && !appShellAssets.has(asset));
// What an install must hold for the app to start offline: the pages of the app, the manifest and the entry of the app with the files it imports. The service worker waits for these only; the rest of
// the precache (the public pages, the documentation, the icons) is fetched after the install, one file at a time, so that a slow connection or one failing request does not lose the whole update.
const entryAssets = new Set();
const entryKey = manifest["index.html"] ? "index.html" : Object.keys(manifest).find((candidate) => manifest[candidate].isEntry);
if (!entryKey) throw new Error("Entry of the app not found in the Vite manifest.");
addManifestEntry(entryKey, entryAssets);
const criticalAssets = ["index.html", "404.html", "app/index.html", "app/books/index.html", "app/patch-notes/index.html", "login/index.html", "site.webmanifest", ...entryAssets, ...managerAssets]
  .filter((asset, index, list) => shellAssets.includes(asset) && list.indexOf(asset) === index);
const source = `self.__NARRARIUM_RELEASE__=${JSON.stringify(pkg.version)};self.__NARRARIUM_PRECACHE__=${JSON.stringify(shellAssets.sort())};self.__NARRARIUM_CRITICAL__=${JSON.stringify(criticalAssets.sort())};self.__NARRARIUM_APP_SHELL_ASSETS__=${JSON.stringify([...appShellAssets].sort())};self.__NARRARIUM_OPTIONAL_ASSETS__=${JSON.stringify(optionalAssets)};\n`;
await writeFile(path.join(distRoot, "precache-manifest.js"), source);
