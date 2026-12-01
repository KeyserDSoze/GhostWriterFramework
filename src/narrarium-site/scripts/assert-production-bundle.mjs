import { readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

if (process.env.NARRARIUM_E2E_BUILD === "1") process.exit(0);

const siteRoot = fileURLToPath(new URL("..", import.meta.url));
const distRoot = path.join(siteRoot, "dist");
const forbidden = ["e2e-google-token", "e2e-google-user", "E2E builds use a deterministic local identity", "NARRARIUM_E2E_BUILD", "VITE_E2E", "__narrariumE2e", "E2eStorageUpgradeResult", "Simulated repository migration crash", "Simulated maintenance removal crash"];
// The limits of the entry, of the initial graph and of the routes (report.budgets.routes below) follow one rule: each is the size measured when it was
// last set, plus about 1% (rounded up to the next 1_000 raw and 500 gzip bytes). That margin is for the ordinary growth of a release or two in what
// a route already loads: new texts, a fix in a shared component, a patch release of a dependency. It is not for a new feature or a new dependency
// on a route, and it no longer has to absorb the other pages of the app: they are kept out of the entry (FIRST_VISIT_ROUTES below), so a new page
// costs the other routes only its route object, a few dozen bytes. Going over a limit is a finding, not a chore: look at what grew; if the growth is
// wanted, raise the limit in the same commit to the new size plus the same margin, and say why next to it.
// Each limit holds for the two builds of a release: the deploy's checks build the site at / (SITE_BASE=/), the job Publish npm packages (npm run release:check)
// at the base GitHub Actions gives it, /GhostWriterFramework/ (vite.config.ts), whose longer addresses cost every route 120 to 183 raw and 51 to 252 gzip bytes
// more (measured on 0.153.0). Measure a limit on the larger of the two.
// Set when the pages moved out of the entry (on 0.94.0): entry 401_552/130_526, initial graph 639_596/208_627 raw/gzip bytes.
// The entry was raised on 0.110.0, at 406_725/132_220: a page of an older version, whose files are gone after a deployment, says that a new version
// is available in the shell instead of failing whole, and neither an update of the app nor that page reloads the tab over an autopilot that runs
// in it (src/lib/staleBuild.ts, src/autopilot/localRuns.ts, the update prompt, the error of a route). That has to be in the entry, because the
// files that would carry it are the old version's, the ones that are gone. What the prompt says while autopilots run comes with the shell.
// On 0.154.0 the entry is 406_806/132_436 at /GhostWriterFramework/, the base of the build of the job Publish npm packages (406_686/132_354 at /): its limit
// leaves it 4_194/1_564 bytes there, more than the 1_500 the limits keep for that build (below), and stays.
// The initial graph was raised on 0.154.0 (it was 646_000/211_000): at /GhostWriterFramework/ it is 645_347/210_655 (645_227/210_573 at /), 653/345 bytes
// under the limit, so a release that added a few hundred bytes to the entry or to what it preloads would pass the deploy's checks and stop the publication
// of the packages, as the docs route did on 0.152.0. Nothing of 0.154.0 is in it (0 raw bytes): the limit is that size plus at least 1_500 bytes, rounded
// up as above.
// Raised in 0.167.9: explicit Planning/quality continuation is mounted from the shell so any page can receive a Resume gate.
// The dialogs remain lazy, but the two stores and state guards add about 4 KB raw to the entry. Entry 414_243 at the publish base.
const INITIAL_ENTRY_RAW_BUDGET = 416_000;
const INITIAL_ENTRY_GZIP_BUDGET = 136_500;
// Raised in 0.157.0 from 647_000 to 648_000 (the graph is 647_502/211_223): a page that runs an older release than the site (its files are gone, and the service worker serves it its old pages
// again at every reload) now mends itself or lets one press end on the new version: the way out (reinstalling the app files, once the site is known to serve a newer version, never over an
// autopilot or an unsaved edit), the loop detection across a reload, what the prompt says it is doing, and its texts in two languages. It has to be in the entry, because the files that would
// carry it are the old release's, the ones that are gone (#133); the checks that go through the service worker are a chunk of their own that every install holds.
// Raised in 0.158.0, with the gzip limit of the entry (above, from 134_000) and the routes below that needed it: after 0.157.0 (#133) grew the entry, at /GhostWriterFramework/, the base of
// the build of the job Publish npm packages, the entry measures 409_102/133_064 and the initial graph 647_643/211_283, 936 compressed and 357 raw bytes under their limits, and no limit is
// left within 1_500 bytes of what it measures there. Nothing of 0.158.0 is in them: Brainstorming and the room of the wildcards load when they are used. Each limit is what it measures
// there plus at least 1_500 bytes, rounded up as above.
// Raised in 0.167.0 (#133, #137): every limit below that is raised in it measured, at /GhostWriterFramework/ and at /, under 1_500 bytes of room once the page code of the app files'
// reinstall grew by about 1_000 to 1_800 bytes: the mark of the page that follows a reinstall, the takeover it asks for when the old worker came back in charge, the registrations of this app
// only, one reinstall at a time, and the order in which the workers are told to stop writing and awaited before the caches go. It is in the entry and in every route's closure because the files
// that would carry it are the old release's, the ones that are gone. Entry 410_361 and initial graph 648_902/211_705 at /GhostWriterFramework/ (the base of the job that publishes the packages).
// What the lifecycle costs is the lifecycle: nothing else is in it. Each limit is what it measures there plus at least 1_500 bytes, rounded up as above.
const INITIAL_GRAPH_RAW_BUDGET = 655_000;
const INITIAL_GRAPH_GZIP_BUDGET = 216_000;
// The text of each document is a chunk of its own (its source ends in `.md?raw`), loaded when the document is opened: the largest one has a limit of
// its own, so that no page of the documentation grows unseen now that the docs route no longer carries the texts.
// The largest is the engine's README, the contract of the whole engine (183_102/60_198 as a chunk in 0.94.0); the limit leaves it a quarter more to grow, and a document
// is fetched only when it is opened, so no route's weight depends on it.
// Raised on 0.114.0, from 230_000/76_000 to 242_000/79_000: the README as a chunk is 235_336/76_873, with what the engine says about the answer of a provider that refuses a request (what is read of it, where it
// is carried) and about the thinking level that a model refuses when the request carries tools (the retry, the memory of the session, the setting, the event). The text is the contract of those two behaviours.
// Raised on 0.115.0, from 242_000/79_000 to 250_000/81_500: the README as a chunk is 242_385/79_074, with what the engine says about the API protocol of a model and the address it may have of its own (where its
// requests go, how a request of the Responses API is built, how its events are read as the pieces that Chat Completions has, where the trail says it). The text is the contract of that behaviour.
// Raised on 0.123.0, from 250_000/81_500 to 258_000/84_000: the README as a chunk is 251_794/82_279, with what the engine says about the review policy of a run
// and the review of a finished book to a target score (its rounds, the rules that stop it, the caps of the book and the limit that stopped a run). The text is the contract of that behaviour.
// Raised on 0.131.0, from 258_000/84_000 to 261_000/85_500: the README as a chunk is 258_061/84_401, with what the engine says about the targets for the readers (their average, each
// reader, the readers that do not count, the reading again after the corrections, the gate that closes a chapter and the stop that names what was missed). The text is the contract of that behaviour.
// Raised in 0.167.10: the engine's public contract now documents versioned planning/quality gates, selected profiles and author-review participation.
// The README chunk measures 264_728/86_941 raw/gzip at the publish base.
const DOCUMENT_CHUNK_RAW_BUDGET = 267_000;
const DOCUMENT_CHUNK_GZIP_BUDGET = 88_500;
const baseline = { entry: { rawBytes: 2_209_160, gzipBytes: 623_927 }, initialGraph: { rawBytes: 3_243_152, gzipBytes: 913_574 } };
// Vite turns an `import()` into a call that first preloads every file the imported chunk needs, all at once (without it the browser finds them one
// level of imports at a time: up to a dozen round trips for a page of the app), and writes their names in the chunk of the call. The entry is in
// every route, so only the routes of a first visit may be imported from it with their list: the router imports every other page through
// src/routes/appPages.ts, a chunk of its own that keeps their lists. In 0.94.0 the entry carried 60 such lists, 48 of them for pages beyond the
// first visit (20_644 raw bytes with their map), and each new page made every route, the public home included, 150 to 250 bytes heavier; now it
// costs them its route object, about 35. test/routePreload.test.mjs keeps the router to this list.
const FIRST_VISIT_ROUTES = ["src/pages/public/PublicBasics.tsx", "src/pages/public/PublicDocs.tsx", "src/pages/public/McpPage.tsx", "src/routes/AuthProvidersRoute.tsx", "src/components/auth/LoginScreen.tsx", "src/pages/GitHubOAuthCallbackPage.tsx", "src/routes/AppShellRoute.tsx", "src/pages/BooksPage.tsx"];
const APP_PAGES_MODULE = "src/routes/appPages.ts";
// Not a route: the registration of the service worker, the checks for a new version and the retries of an install that failed (0.150.0). `pwa.ts` loads it once the page has been
// drawn, from the entry, so its list (the entry's own vendor chunk, which is already there, and its file: a few dozen bytes) is the one list besides the routes. It used to be inside the
// entry; out of it, the entry is smaller by what the checks of a phone that comes back from the background needed (src/pwaManager.ts).
const PWA_MANAGER_MODULE = "src/pwaManager.ts";
// The map and the lists of the entry: 6_289 raw bytes when the pages moved out (163 files, almost all in the closure of the shell of the app), and room
// for about 40 more files in the closures of the routes of a first visit (each costs about 40 bytes, its name in the map and its index in a list).
const ENTRY_PRELOAD_RAW_BUDGET = 8_200;

async function filesUnder(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(target));
    else files.push(target);
  }
  return files;
}

for (const file of await filesUnder(distRoot)) {
  const content = await readFile(file, "utf8").catch(() => "");
  const match = forbidden.find((value) => content.includes(value));
  if (match) throw new Error(`[production-bundle] Forbidden E2E marker '${match}' found in ${path.relative(distRoot, file)}.`);
}

const indexHtml = await readFile(path.join(distRoot, "index.html"), "utf8");
const entryMatch = /<script[^>]+type="module"[^>]+src="([^"]+)"/.exec(indexHtml);
if (!entryMatch) throw new Error("[production-bundle] Initial module entry was not found in index.html.");
const assetOffset = entryMatch[1].indexOf("/assets/");
const entryRelative = assetOffset >= 0 ? entryMatch[1].slice(assetOffset + 1) : entryMatch[1].replace(/^\.?\//, "").replace(/^\//, "");
const entryPath = path.join(distRoot, entryRelative);
const entry = await readFile(entryPath);
const entryText = entry.toString("utf8");
for (const marker of ["LiberationSerif-Regular.ttf", "font/ttf;base64"]) {
  if (entryText.includes(marker)) throw new Error(`[production-bundle] Lazy export marker '${marker}' leaked into the initial entry.`);
}
const preloads = [...indexHtml.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="([^"]+)"/g)].map((match) => match[1]);
const forbiddenPreload = preloads.find((href) => /auth|ai-vendor|github|zip|docs|BookExport|pdfFonts|jspdf|repository/i.test(href));
if (forbiddenPreload) throw new Error(`[production-bundle] Optional feature chunk '${forbiddenPreload}' leaked into the initial HTML preload graph.`);
const eagerExport = preloads.find((href) => /BookExport|pdfFonts|jspdf/i.test(href));
if (eagerExport) throw new Error(`[production-bundle] Export chunk '${eagerExport}' is eagerly preloaded.`);
const rawBytes = (await stat(entryPath)).size;
const gzipBytes = gzipSync(entry).byteLength;
if (rawBytes > INITIAL_ENTRY_RAW_BUDGET) throw new Error(`[production-bundle] Initial entry ${rawBytes} bytes exceeds ${INITIAL_ENTRY_RAW_BUDGET}.`);
if (gzipBytes > INITIAL_ENTRY_GZIP_BUDGET) throw new Error(`[production-bundle] Initial entry gzip ${gzipBytes} bytes exceeds ${INITIAL_ENTRY_GZIP_BUDGET}.`);
const staticPaths = [entryPath, ...preloads.map((href) => {
  const offset = href.indexOf("/assets/");
  return path.join(distRoot, offset >= 0 ? href.slice(offset + 1) : href.replace(/^\/?/, ""));
})];
let graphRawBytes = 0;
let graphGzipBytes = 0;
for (const file of staticPaths) {
  const content = await readFile(file);
  const text = content.toString("utf8");
  for (const marker of ["LiberationSerif-Regular.ttf", "font/ttf;base64", "submission-package.zip", "application/epub+zip"]) {
    if (text.includes(marker)) throw new Error(`[production-bundle] Eager export implementation marker '${marker}' found in ${path.relative(distRoot, file)}.`);
  }
  // The spend in the top bar and the dashboard of the costs load after the page is drawn (their own chunks): none of their markup is in the initial graph.
  for (const marker of ["data-costs-indicator", "data-costs-table", "data-dashboard-filters"]) {
    if (text.includes(marker)) throw new Error(`[production-bundle] Lazy costs marker '${marker}' found in the initial graph, in ${path.relative(distRoot, file)}.`);
  }
  graphRawBytes += content.byteLength;
  graphGzipBytes += gzipSync(content).byteLength;
}
if (graphRawBytes > INITIAL_GRAPH_RAW_BUDGET) throw new Error(`[production-bundle] Initial graph ${graphRawBytes} bytes exceeds ${INITIAL_GRAPH_RAW_BUDGET}.`);
if (graphGzipBytes > INITIAL_GRAPH_GZIP_BUDGET) throw new Error(`[production-bundle] Initial graph gzip ${graphGzipBytes} bytes exceeds ${INITIAL_GRAPH_GZIP_BUDGET}.`);
const report = {
  baseline,
  current: {
    entry: { file: path.relative(distRoot, entryPath), rawBytes, gzipBytes },
    initialGraph: { files: staticPaths.map((file) => path.relative(distRoot, file)), rawBytes: graphRawBytes, gzipBytes: graphGzipBytes },
  },
  budgets: { entry: { rawBytes: INITIAL_ENTRY_RAW_BUDGET, gzipBytes: INITIAL_ENTRY_GZIP_BUDGET }, initialGraph: { rawBytes: INITIAL_GRAPH_RAW_BUDGET, gzipBytes: INITIAL_GRAPH_GZIP_BUDGET } },
};
const manifestPath = path.join(distRoot, ".vite", "manifest.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
/** The chunk of a source in the manifest: its own, or the one named after it when the chunking groups it with others. */
function manifestKeyOf(source) {
  const expectedName = path.basename(source, path.extname(source));
  return Object.keys(manifest).find((candidate) => candidate === source || manifest[candidate].src === source || manifest[candidate].name === expectedName);
}
// Which imports of the entry carry a list, read from the manifest as Vite computes it (with the default `build.modulePreload`): what a dynamic import
// preloads is the imported chunk, the chunks it imports in turn (not the entry, which is there already) and their CSS; one file alone has no list.
const entryKey = Object.keys(manifest).find((key) => manifest[key].isEntry && manifest[key].file === entryRelative) ?? "index.html";
function preloadedWith(key) {
  const files = new Set();
  const visit = (current) => {
    const chunk = manifest[current];
    if (!chunk || current === entryKey || files.has(chunk.file)) return;
    files.add(chunk.file);
    for (const css of chunk.css ?? []) files.add(css);
    for (const dependency of chunk.imports ?? []) visit(dependency);
  };
  visit(key);
  return files;
}
const allowedLists = new Map([...FIRST_VISIT_ROUTES, APP_PAGES_MODULE, PWA_MANAGER_MODULE].map((source) => [manifestKeyOf(source), source]));
const withList = [...new Set(manifest[entryKey]?.dynamicImports ?? [])].filter((key) => preloadedWith(key).size > 1);
const strayLists = withList.filter((key) => !allowedLists.has(key)).map((key) => manifest[key]?.src ?? key);
if (strayLists.length) throw new Error(`[production-bundle] The entry carries the preload list of ${strayLists.join(", ")}: the entry is in every route, so only the routes of a first visit (FIRST_VISIT_ROUTES) may be imported from it with their list. A page of the app is loaded through ${APP_PAGES_MODULE} (appPage("Name") in the router); anything else should be imported from a chunk that is not the entry.`);
// And what they weigh, read from the entry: the names of the files (once, in `__vite__mapDeps`) and, after each `import()`, the indices of those it needs.
const fileNames = /const __vite__mapDeps=\(i,m=__vite__mapDeps,d=\(m\.f\|\|\(m\.f=(\[[^\]]*\])\)\)\)=>i\.map\(i=>d\[i\]\);/.exec(entryText);
const lists = [...entryText.matchAll(/__vite__mapDeps\(\[[\d,]*\]\)/g)];
if (withList.length && (!fileNames || !lists.length)) throw new Error(`[production-bundle] The manifest says that ${withList.length} imports of the entry preload their files, but the entry has no preload map this check can read: Vite writes it differently now, and this check must learn the new form.`);
const entryPreload = {
  files: fileNames ? JSON.parse(fileNames[1]).length : 0,
  mapBytes: fileNames ? Buffer.byteLength(fileNames[0]) : 0,
  listBytes: lists.reduce((sum, list) => sum + Buffer.byteLength(list[0]), 0),
  routes: withList.map((key) => allowedLists.get(key)).sort(),
};
entryPreload.rawBytes = entryPreload.mapBytes + entryPreload.listBytes;
report.current.entryPreload = entryPreload;
report.budgets.entryPreload = { rawBytes: ENTRY_PRELOAD_RAW_BUDGET };
// Where the lists of the other pages went: the chunk of their loaders, asked for in the background with the shell of the app (no route waits for it
// but a page opened directly). It grows with each page by what the entry used to (120 to 230 bytes), and is reported rather than limited.
const appPagesKey = manifestKeyOf(APP_PAGES_MODULE);
if (appPagesKey) {
  const content = await readFile(path.join(distRoot, manifest[appPagesKey].file));
  report.current.appPages = { file: manifest[appPagesKey].file, rawBytes: content.byteLength, gzipBytes: gzipSync(content).byteLength, imports: new Set(manifest[appPagesKey].dynamicImports ?? []).size };
}
if (entryPreload.rawBytes > ENTRY_PRELOAD_RAW_BUDGET) throw new Error(`[production-bundle] The preload map of the entry is ${entryPreload.rawBytes} raw bytes (${entryPreload.files} files, the lists of ${entryPreload.routes.length} imports), over its ${ENTRY_PRELOAD_RAW_BUDGET}.`);
const routeSources = {
  home: "src/pages/public/PublicBasics.tsx",
  docs: "src/pages/public/PublicDocs.tsx",
  mcp: "src/pages/public/McpPage.tsx",
  login: "src/components/auth/LoginScreen.tsx",
  appShell: "src/routes/AppShellRoute.tsx",
};
const routeGraphs = {};
for (const [name, source] of Object.entries(routeSources)) {
  const key = manifestKeyOf(source);
  if (!key) throw new Error(`[production-bundle] Route manifest entry not found for ${source}.`);
  const files = new Set();
  const visit = (entryKey) => {
    const entry = manifest[entryKey];
    if (!entry || files.has(entry.file)) return;
    files.add(entry.file);
    for (const dependency of entry.imports ?? []) visit(dependency);
  };
  visit(key);
  const paths = [...files].map((file) => path.join(distRoot, file));
  const buffers = await Promise.all(paths.map((file) => readFile(file)));
  routeGraphs[name] = { files: [...files].sort(), rawBytes: buffers.reduce((sum, buffer) => sum + buffer.byteLength, 0), gzipBytes: buffers.reduce((sum, buffer) => sum + gzipSync(buffer).byteLength, 0) };
}
report.current.routes = routeGraphs;
// By the rule above, from the sizes measured when the pages moved out of the entry (on 0.94.0), raw/gzip: about 17_210/4_150 bytes less than in
// 0.94.0 for every public route and the sign-in, what the entry carried for the pages of the app.
report.budgets.routes = {
  // Raised in 0.154.0 for the same reason as the initial graph (it was 718_000/237_500, set for 710_852/234_987): at /GhostWriterFramework/ the route is
  // 716_703/237_279 (716_583/237_206 at /), 1_297/221 bytes under the limit, and nothing of 0.154.0 is in it; the same rule gives the limit.
  // Raised in 0.157.0 by 1_000 (home), 2_000 (docs) and 2_000 (mcp) raw bytes, with the initial graph (see above): the public routes carry the entry, which grew by what a page of an older release needs
  // to mend itself (2.3 KB raw, a part of it texts in two languages). Measured at /: home 718_862/237_846, docs 841_196/273_371, mcp 799_184/255_814.
  // Raised in 0.158.0 with the entry (see above): at /GhostWriterFramework/ the route measures 719_003/237_912, 997/1_088 bytes under the limit (718_862/237_874 at /).
  // Raised in 0.163.0, only in gzip (it was 239_500): the entry carries the guard of the replacement of the app files against a worker that comes back (src/lib/staleHeal.ts, about 140 raw bytes in every route that loads
  // the entry); at /GhostWriterFramework/ the route measures 238_015 compressed, 1_485 under the limit, less than the 1_500 the limits keep for that build; the rule above gives the new one.
  home: { rawBytes: 727_000, gzipBytes: 242_000 }, // 726_131/240_323 at 0.167.14 after the audited React Router patch; keep 869 raw bytes of headroom
  // The index of the documents and the page, not their texts (1_363_407/446_811 with every text inside, before they were split out).
  // Raised in 0.153.0 (it was 839_000/273_000, set for 830_444/270_211): at /GhostWriterFramework/, the base of the build of the job Publish npm packages, the
  // route measured 839_037/272_770, 37 bytes over, and that stopped the publication of the engine 0.1.37 (site 0.152.0); the deploy's checks build it at /,
  // where it is 838_917/272_718, and passed. Nothing of this release is in it (0 raw bytes): it is the entry, the vendor of the framework, the page and its hero,
  // the index of the documents (their titles and summaries) and the Markdown renderer, and 5_134 of the 8_473 raw bytes it grew since the limit was set are the
  // entry's (see above). The limit is the larger of the two builds plus about 1_500 bytes, rounded up as above.
  // Raised in 0.158.0, only in gzip, with the entry (see above): at /GhostWriterFramework/ the route measures 841_337/273_434, 1_066 compressed bytes under the limit (841_196/273_392 at /).
  // Raised in 0.163.0 (it was 843_000/275_000) with the entry, as the home route: at /GhostWriterFramework/ it measures 841_551/273_532, 1_449/1_468 bytes under the limit.
  docs: { rawBytes: 849_000, gzipBytes: 277_000 }, // 0.167.0: 842_593 raw at /GhostWriterFramework/; 0.167.9 adds the shell planning gates
  // The page of the MCP: the list of the tools of a book's MCP and the texts of its section load with it and with no other page (849_032/274_452 with
  // every tool of the local package and the whole docs page in it, before it was split out of the docs route).
  // Raised in 0.142.0 (it was 794_000/254_500, and 0.141.0 left the route 793_612/254_184, 388/316 bytes under it): the wildcards put 1_827/446 bytes in it,
  // which are the specification and the guide of the room in the index of the documents that the public pages carry (their titles and summaries; the summary
  // of the specification was cut to one sentence before raising) and, in the entry, the entry «Wildcards» of the menu of a book, the two words of the right
  // click and the Italian name of the Copilot's tool (its description shortened before raising). The page, the dialog, the room, their texts and the
  // documents themselves load when they are used. The entry of the Brainstormer in the Profiles group (119/37 bytes: its label in the two texts that are always loaded and its route) is
  // in the same figure.
  // Raised in 0.150.0 by 500/500 bytes (the route is 796_618/255_097): the entry carries the way out of an app that does not update (reinstalling its files, in the page of a route
  // that failed), what the page says when an update did not start, and the state of the install; the checks themselves left the entry for a chunk of their own (src/pwaManager.ts).
  // Raised in 0.153.0 for the same reason as the docs route (it was 797_000/255_500): at /GhostWriterFramework/ it measured 797_025/255_213, 25 bytes over (796_905/255_162
  // at /, where the deploy's checks build it); the same rule gives the limit.
  // Raised in 0.158.0, only in gzip, with the entry (see above): at /GhostWriterFramework/ the route measures 799_325/255_879, 1_121 compressed bytes under the limit (799_184/255_840 at /).
  // Raised in 0.163.0, only in raw bytes (it was 801_000), with the entry, as the home route: at /GhostWriterFramework/ it measures 799_539, 1_461 under the limit.
  // Raised in 0.165.0, only in gzip, by 500 bytes: the entry carries what the top bar of a phone needs to hold the essentials and keep the rest in a sheet (the media query and the title);
  // at /GhostWriterFramework/ the route measures 799_616/256_031, 1_469 compressed bytes under the old limit, and the limit keeps 1_969 bytes of room.
  mcp: { rawBytes: 807_000, gzipBytes: 259_500 }, // 0.167.0: 800_581 raw at /GhostWriterFramework/; 0.167.9 adds the shell planning gates
  // Raised in 0.158.0, only in gzip, with the entry (see above): at /GhostWriterFramework/ the sign-in measures 938_345/292_220, 280 compressed bytes under the limit (938_183/292_171 at /).
  // Raised in 0.163.0, only in raw bytes (it was 940_000), with the entry, as the home route: at /GhostWriterFramework/ the sign-in measures 938_558, 1_442 under the limit.
  login: { rawBytes: 946_000, gzipBytes: 296_500 }, // 0.167.0: 939_604 raw and 292_590 gzip at /GhostWriterFramework/; 0.167.9 adds the shell planning gates
  // Raised in 0.107.0 by the same margin (it was 2_703_000/819_500 for 2_675_530/810_894): the store of the shell follows the text of the step that runs
  // by the engine's own rule (applyLiveProgress, a chunk of 1_568/614 bytes it shares with the autopilot), so that no panel can disagree with the engine.
  // Raised in 0.112.0 by the same rule (it was 2_718_000/829_000; 0.110.0 and 0.111.0 brought the shell to 2_688_636/823_284): the branch of the book in
  // the top bar, the triggers of the automatic sync of its branches and the memory of the branches that the settings load with, 18_437/5_690 bytes. The
  // switcher, the sync itself (and GitHub's client with it), their texts and the settings of the branches load when they are used.
  // Raised in 0.124.0 by the same rule, but by less than 1 % (it was 2_735_000/837_500; 0.119.0 brought the shell to 2_727_538/836_205): the annotations of the
  // reader put 4_306/1_608 bytes in it, which is the entry «Annotate» of the menu of a selection (and the registry that lets a page add items to it), the label
  // of the shortcut in the list of the keyboard shortcuts, the two entries of the side menus, the annotation files in the structure of a book and the merge of
  // their two copies at the sync. Taken out of the shell before raising: the rule that merges the tags of two copies of the account data (729 bytes, loaded where
  // a divergence is resolved), the keys of the shortcut and the library's store (about 430). The reader, the dialogs, the list of a chapter, the tags in
  // Settings and their texts load when they are used.
  // Raised in 0.148.0, only in gzip (2_745_000/842_000 stays for the raw bytes, which fell to 2_730_191): the five branches that landed together (the Wildcards, the
  // Brainstormer's page, the Studio's reviews, «Review and complete» and where the autopilot runs) each kept the shell under 842_000 alone, and their sum is 851_611
  // when compressed, 13_798 over the 837_813 of 0.124.0, with fewer raw bytes: each brought its entry of the book menu, its two texts that are always loaded and its
  // route, and the chunks they share are split differently now. Nothing was taken out of the shell for it: the limit follows what is measured, with 3_389 bytes of room.
  // Raised in 0.151.0, only in gzip again (the raw bytes stay at 2_745_000 and measure 2_743_468): the update of the installed app (0.150.0: the page App and updates, the
  // chip, the retry and the report of the install) and the version of the data of the account (0.151.0: the guard and the two messages) each fitted alone, and together
  // they measure 855_793 compressed, 793 over the limit of 0.148.0. Each kept its large parts in lazy chunks; what the shell carries are their entries, the two texts that
  // are always loaded and the shared chunks, which are cut differently now. The limit follows what is measured, with 4_207 bytes of room.
  // Raised in 0.165.0, only in raw bytes (the gzip limit of 860_000 stays, at 856_799 measured): the top bar of a phone keeps the essentials and holds the rest in a sheet (the costs, the
  // branch, the repository, the panels), which put about 2_700 raw bytes in the shell: the media query that tells a phone, the sections of the sheet and their words in the two languages
  // that are always loaded. The sheet itself (its dialog and its sections) is a chunk of its own, loaded when «More» is first pressed. At /GhostWriterFramework/ the shell measures
  // 2_745_364/856_799; the limit leaves 1_636 bytes of room.
  // Raised in 0.166.0, only in raw bytes, by 500 (the gzip limit of 860_000 stays, at 857_025 measured): «Follow along» (the page follows the autopilot) puts about 570 raw bytes in the shell: the
  // state of the mode in the store of the autopilot and the entry of its strip in the layout. The strip itself, its policy and its words are chunks of their own, loaded when the mode is turned on.
  // At /GhostWriterFramework/ the shell measures 2_745_934/857_025; the limit leaves 1_566 bytes of room.
  // Raised in 0.167.3, only in raw bytes: the compound-save registry and the workflow-wide Story Bible instructions add 3_614 raw bytes to the shell,
  // while gzip stays below its existing limit at 858_157. At /GhostWriterFramework/ the measured route graph is 2_749_548/858_157.
  // Raised in 0.167.9: the full Planning/profile redesign adds the lazy quality-dialog graph, selected-profile resolution and shared profile workspaces.
  // At /GhostWriterFramework/ it measures 2_779_350/866_539 raw/gzip bytes; keep the same release margin as the other app-shell features.
  appShell: { rawBytes: 2_783_000, gzipBytes: 870_000 },
};
for (const [name, budget] of Object.entries(report.budgets.routes)) {
  const actual = routeGraphs[name];
  if (actual.rawBytes > budget.rawBytes || actual.gzipBytes > budget.gzipBytes) throw new Error(`[production-bundle] ${name} route graph ${actual.rawBytes}/${actual.gzipBytes} exceeds ${budget.rawBytes}/${budget.gzipBytes} raw/gzip bytes.`);
}
const documents = await Promise.all(Object.entries(manifest).filter(([key, entry]) => (entry.src ?? key).endsWith(".md?raw")).map(async ([key, entry]) => {
  const content = await readFile(path.join(distRoot, entry.file));
  return { file: entry.file, source: entry.src ?? key, rawBytes: content.byteLength, gzipBytes: gzipSync(content).byteLength };
}));
documents.sort((left, right) => right.rawBytes - left.rawBytes || left.file.localeCompare(right.file));
report.current.documents = { count: documents.length, rawBytes: documents.reduce((sum, document) => sum + document.rawBytes, 0), gzipBytes: documents.reduce((sum, document) => sum + document.gzipBytes, 0), largest: documents[0] ?? null };
report.budgets.document = { rawBytes: DOCUMENT_CHUNK_RAW_BUDGET, gzipBytes: DOCUMENT_CHUNK_GZIP_BUDGET };
for (const document of documents) {
  if (document.rawBytes > DOCUMENT_CHUNK_RAW_BUDGET || document.gzipBytes > DOCUMENT_CHUNK_GZIP_BUDGET) throw new Error(`[production-bundle] Document chunk ${document.file} (${document.source}) ${document.rawBytes}/${document.gzipBytes} exceeds ${DOCUMENT_CHUNK_RAW_BUDGET}/${DOCUMENT_CHUNK_GZIP_BUDGET} raw/gzip bytes.`);
}
await writeFile(path.join(distRoot, "bundle-report.json"), `${JSON.stringify(report, null, 2)}\n`);
await rm(path.join(distRoot, ".vite"), { recursive: true, force: true });

console.log(`[production-bundle] Entry ${rawBytes}/${gzipBytes} and initial graph ${graphRawBytes}/${graphGzipBytes} raw/gzip bytes; preload map of the entry ${entryPreload.rawBytes}/${ENTRY_PRELOAD_RAW_BUDGET} raw bytes (${entryPreload.files} files, the lists of ${entryPreload.routes.length} imports); no E2E or eager export markers found.`);
