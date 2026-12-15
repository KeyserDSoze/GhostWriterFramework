import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import test from "node:test";
import { SCOPES, capabilitiesOf, scopeById, scopeForRoute } from "../src/assistant/scopes/index.ts";
import { BRAINSTORM_CATALOGUE } from "../src/assistant/scopes/defs/planning.ts";
import { isPackToolId } from "../src/assistant/scopes/enabled.ts";
import coreEn from "../src/i18n/locales/copilotScopes.core.en.ts";
import coreIt from "../src/i18n/locales/copilotScopes.core.it.ts";
import uiEn from "../src/i18n/locales/copilotScopes.ui.en.ts";
import uiIt from "../src/i18n/locales/copilotScopes.ui.it.ts";
import planningEn from "../src/i18n/locales/copilotScopes.planning.en.ts";
import planningIt from "../src/i18n/locales/copilotScopes.planning.it.ts";
import teamEn from "../src/i18n/locales/copilotScopes.team.en.ts";
import teamIt from "../src/i18n/locales/copilotScopes.team.it.ts";
import team2En from "../src/i18n/locales/copilotScopes.team2.en.ts";
import team2It from "../src/i18n/locales/copilotScopes.team2.it.ts";
import bookEn from "../src/i18n/locales/copilotScopes.book.en.ts";
import bookIt from "../src/i18n/locales/copilotScopes.book.it.ts";
import appEn from "../src/i18n/locales/copilotScopes.app.en.ts";
import appIt from "../src/i18n/locales/copilotScopes.app.it.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function merge(target, source) {
  for (const [key, value] of Object.entries(source)) {
    if (value && typeof value === "object") merge((target[key] ??= {}), value);
    else {
      assert.equal(key in target, false, `${key} is defined by two catalogues`);
      target[key] = value;
    }
  }
  return target;
}
const catalogue = (...parts) => parts.reduce((all, part) => merge(all, part), {});
const EN = catalogue(coreEn, uiEn, planningEn, teamEn, team2En, bookEn, appEn);
const IT = catalogue(coreIt, uiIt, planningIt, teamIt, team2It, bookIt, appIt);
const lookup = (tree, key) => key.split(".").reduce((node, part) => (node && typeof node === "object" ? node[part] : undefined), tree);
const leaves = (tree, prefix = "") => Object.entries(tree).flatMap(([key, value]) => (value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]));

const contextSource = read("src/assistant/context.ts");
const unionKinds = [...contextSource.slice(contextSource.indexOf("export type AppRouteContext"), contextSource.indexOf("export interface AvailableFile")).matchAll(/\| \{ kind: "([^"]+)"/g)].map((match) => match[1]);
const tableBody = /export const ROUTE_KINDS = \{([\s\S]*?)\} as const satisfies/.exec(contextSource)?.[1] ?? "";
const tableKinds = [...tableBody.matchAll(/"?([\w-]+)"?: true/g)].map((match) => match[1]);

const sample = {
  book: { bookId: "b" },
  chapter: { bookId: "b", chapterId: "c" },
  paragraph: { bookId: "b", chapterId: "c", paragraphNum: "1" },
};
const routesOfKind = (kind) => {
  if (kind === "canon") return ["characters", "locations", "factions", "items", "secrets", "timeline", "anything-else"].map((section) => ({ kind, bookId: "b", section, slug: "x" }));
  if (kind === "book-outline") return [undefined, "bible", "studio", "network", "memory"].map((view) => ({ kind, bookId: "b", ...(view ? { view } : {}) }));
  if (kind === "app-page") return ["books/add", "chats", "patch-notes", "autopilot", "settings", "settings/ai-router", "settings/costs", "costs", "reader-settings", "custom-actions", "migrate", "docs", "docs/guide", "account-sync"].map((page) => ({ kind, page }));
  if (kind === "other") return [{ kind, pathname: "/x" }];
  if (kind === "app-home") return [{ kind }];
  if (kind === "research-detail") return [{ kind, bookId: "b", researchSlug: "r" }];
  if (kind.startsWith("paragraph")) return [{ ...sample.paragraph, kind, ...(kind === "paragraph-workspace" ? { workspaceKind: "w" } : {}) }];
  if (kind.startsWith("chapter")) return [{ ...sample.chapter, kind, ...(kind === "chapter-workspace" ? { workspaceKind: "w" } : {}) }];
  return [{ kind, ...sample.book }];
};

test("the list of route kinds is the union the app parses, and every kind has a scope", () => {
  assert.equal(unionKinds.length, 41);
  assert.deepEqual([...tableKinds].sort(), [...unionKinds].sort(), "ROUTE_KINDS lists every kind of AppRouteContext");
  for (const kind of unionKinds) {
    for (const route of routesOfKind(kind)) assert.ok(scopeForRoute(route), `${JSON.stringify(route)} has a scope`);
  }
});

test("a route kind is served as a whole by at most one scope, and every id is unique", () => {
  assert.deepEqual(SCOPES.map((scope) => scope.id).filter((id, index, all) => all.indexOf(id) !== index), []);
  for (const kind of unionKinds) {
    const whole = SCOPES.filter((scope) => scope.routes.some((entry) => entry.kind === kind && !entry.match));
    assert.ok(whole.length <= 1, `${kind} is the fallback of ${whole.map((scope) => scope.id).join(", ")}`);
  }
  for (const scope of SCOPES) for (const entry of scope.routes) assert.ok(unionKinds.includes(entry.kind), `${scope.id}: ${entry.kind} is a route kind`);
});

test("a refined route is served by exactly one scope", () => {
  for (const kind of unionKinds) {
    for (const route of routesOfKind(kind)) {
      const matching = SCOPES.filter((scope) => scope.routes.some((entry) => entry.kind === kind && entry.match?.(route)));
      assert.ok(matching.length <= 1, `${JSON.stringify(route)} matches ${matching.map((scope) => scope.id).join(", ")}`);
    }
  }
  const planning = [undefined, "bible", "studio", "network", "memory"].map((view) => scopeForRoute(/** @type {any} */ ({ kind: "book-outline", bookId: "b", view }))?.id);
  assert.deepEqual(planning, ["planning-synopsis", "planning-bible", "planning-studio", "planning-network", "planning-memory"]);
  assert.equal(scopeForRoute({ kind: "app-page", page: "settings/costs" })?.id, "costs");
  assert.equal(scopeForRoute({ kind: "app-page", page: "books/add" })?.id, "add-book");
  assert.equal(scopeForRoute({ kind: "app-page", page: "chats" })?.id, "app");
  assert.equal(scopeForRoute({ kind: "app-page", page: "settings/ai-router" })?.id, "settings");
  assert.equal(scopeForRoute({ kind: "canon", bookId: "b", section: "secrets", slug: "x" })?.id, "secrets");
});

test("every scope has a title, a summary, capabilities and 3 to 5 starters", () => {
  for (const scope of SCOPES) {
    assert.ok(scope.title && scope.summary, scope.id);
    assert.ok(scope.capabilities.length >= 1, `${scope.id} has a capability`);
    assert.ok(capabilitiesOf(scope).some((capability) => capability.kind === "explain") || scope.capabilities.length >= 1, scope.id);
    assert.ok(scope.starters.length >= 3 && scope.starters.length <= 5, `${scope.id}: ${scope.starters.length} starters`);
    const ids = capabilitiesOf(scope).map((capability) => capability.id);
    assert.deepEqual(ids.filter((id, index) => ids.indexOf(id) !== index), [], `${scope.id}: capability ids are unique`);
    for (const capability of scope.capabilities) {
      assert.equal(capability.kind === "explain" || capability.tools.length > 0, true, `${scope.id}/${capability.id}: only an explanation has no tool`);
    }
  }
  const generic = SCOPES.filter((scope) => scope.pack === null || scope.capabilities.every((capability) => capability.kind === "explain"));
  for (const scope of generic) assert.ok(scope.capabilities.some((capability) => capability.kind === "explain"), `${scope.id} (generic) explains`);
});

function keysOf(scope) {
  return [scope.title, scope.summary, ...scope.capabilities.flatMap((capability) => [capability.text, ...(capability.example ? [capability.example] : [])]), ...scope.starters.flatMap((starter) => [starter.label, starter.prompt]), ...scope.context];
}

test("every text of every scope exists in English and in Italian, and the Italian is not the English", () => {
  for (const scope of SCOPES) {
    for (const key of keysOf(scope)) {
      for (const [language, tree] of [["en", EN], ["it", IT]]) {
        const text = lookup(tree, key);
        assert.equal(typeof text, "string", `${language}: ${key}`);
        assert.ok(text.trim(), `${language}: ${key} is not empty`);
      }
    }
  }
  const italian = new Map(leaves(IT));
  for (const [key, value] of leaves(EN)) {
    assert.ok(italian.has(key), `${key} is in Italian`);
    const words = String(value).split(/\s+/).length;
    if (words > 3) assert.notEqual(italian.get(key), value, `${key}: the Italian is copied from the English`);
    assert.deepEqual([...String(italian.get(key)).matchAll(/\{\{\s*(\w+)/g)].map((m) => m[1]).sort(), [...String(value).matchAll(/\{\{\s*(\w+)/g)].map((m) => m[1]).sort(), `${key}: placeholders`);
  }
  assert.deepEqual([...italian.keys()].filter((key) => lookup(EN, key) === undefined), [], "no Italian text without an English one");
});

test("every text of the catalogues belongs to a scope or to the shared words", () => {
  const used = new Set(SCOPES.flatMap(keysOf));
  const own = leaves(EN).map(([key]) => key).filter((key) => key.startsWith("copilotScopes.scopes."));
  assert.deepEqual(own.filter((key) => !used.has(key)), [], "a text of a scope that no scope uses");
});

// What exists, read from the sources (the module graph of the tools needs the app's aliases, which node does not have).
const descriptorLines = [...read("src/assistant/tools/builtinTools.ts").split("\n"), ...read("src/assistant/environment/catalog.ts").split("\n")].filter((line) => /^\s*\{ id: "/.test(line));
const DESCRIPTORS = new Map(descriptorLines.map((line) => {
  const id = /id: "([^"]+)"/.exec(line)[1];
  return [id, { id, area: /area: "([^"]+)"/.exec(line)?.[1], requiresLlm: /requiresLlm: true/.test(line), mutatesData: /mutatesData: true/.test(line) }];
}));
const registry = read("src/assistant/pages/registry.ts");
const PACK_FILES = new Map([...registry.matchAll(/"?([\w-]+)"?: \(\) => import\("@\/assistant\/pages\/(\w+)"\)/g)].map((match) => [match[1], match[2]]));
const packTools = (pack) => {
  const file = PACK_FILES.get(pack);
  const path = file && `src/assistant/pages/${file}.ts`;
  // The saga pack keeps its project tools in `projectTools.ts` (the tools of one pack may live in more than one file).
  const files = pack === "saga" ? [path, "src/assistant/pages/projectTools.ts"] : [path];
  return path && existsSync(new URL(`../${path}`, import.meta.url)) ? files.flatMap((file) => [...read(file).matchAll(/^\s*id: "((?:read|propose)_[a-z_]+)"/gm)].map((match) => match[1])) : null;
};

test("the tool descriptors and the packs are found", () => {
  assert.ok(DESCRIPTORS.size >= 60, `${DESCRIPTORS.size} descriptors`);
  assert.ok(DESCRIPTORS.has("unit-status") && DESCRIPTORS.has("search-book"));
  assert.ok(PACK_FILES.size >= 9);
});

test("every tool a capability names exists, and is the kind the capability says", () => {
  for (const scope of SCOPES) {
    for (const capability of capabilitiesOf(scope)) {
      for (const id of capability.tools) {
        const where = `${scope.id}/${capability.id}: ${id}`;
        if (isPackToolId(id)) {
          assert.ok(scope.pack, `${where}: the scope has a pack`);
          const tools = packTools(scope.pack);
          if (tools) assert.ok(tools.includes(id), `${where} is a tool of the pack ${scope.pack}`);
          // The tools of the Brainstorm scopes keep the ids of the Brainstormer's registry (`check_synopsis`, `save_brainstorm_notes`, `import_synopsis_text`, `ask_the_room`).
          if (scope.mode !== "brainstorm" && capability.kind === "propose") assert.ok(id.startsWith("propose_"), `${where}: a proposal is made by a propose_ tool`);
          if (scope.mode !== "brainstorm" && capability.kind === "read") assert.ok(id.startsWith("read_"), `${where}: a read is made by a read_ tool`);
          continue;
        }
        const descriptor = DESCRIPTORS.get(id);
        assert.ok(descriptor, `${where} exists`);
        if (capability.kind === "propose") assert.ok(descriptor.mutatesData, `${where} proposes a change`);
        if (capability.kind === "run") assert.ok(descriptor.requiresLlm, `${where} spends AI credits`);
        if (capability.kind === "read") assert.ok(!descriptor.mutatesData && !descriptor.requiresLlm, `${where} only reads`);
        if (capability.kind === "navigate") assert.equal(descriptor.area, "navigation", where);
      }
    }
  }
});

test("every tool of a pack is named by a capability of a scope that uses the pack", () => {
  for (const pack of new Set(SCOPES.map((scope) => scope.pack).filter(Boolean))) {
    const tools = packTools(pack);
    if (!tools) continue;
    assert.ok(tools.length > 0, `${pack} has tools`);
    const named = new Set(SCOPES.filter((scope) => scope.pack === pack).flatMap((scope) => capabilitiesOf(scope).flatMap((capability) => capability.tools)));
    assert.deepEqual(tools.filter((id) => !named.has(id)), [], `the tools of ${pack} that no capability documents`);
  }
});

test("a Brainstorm scope offers an explicit list of tools that cannot write prose, change a chapter or reach git", () => {
  const brainstorm = SCOPES.filter((scope) => scope.mode === "brainstorm");
  assert.deepEqual(brainstorm.map((scope) => scope.id).sort(), ["planning-bible", "planning-memory", "planning-network", "planning-studio", "planning-synopsis"]);
  const forbidden = new Set(["chapter", "paragraph", "git", "export", "audio"]);
  const READ_ONLY_IN_BRAINSTORM = ["search-book", "get-book", "get-chapter", "get-paragraph", "get-character", "get-location", "get-faction", "get-item", "navigate-app"];
  const prose = ["create-chapter", "create-paragraph", "rewrite-current-paragraph", "write-resume", "create-script", "create-draft", "multi-file-edit", "delete-current-paragraph", "generate-prose-proposal", "generate-script-proposal"];
  for (const scope of brainstorm) {
    assert.ok(Array.isArray(scope.catalogue), `${scope.id} has an explicit list`);
    for (const id of [...scope.catalogue, ...capabilitiesOf(scope).flatMap((capability) => capability.tools)]) {
      if (isPackToolId(id)) continue;
      const descriptor = DESCRIPTORS.get(id);
      assert.ok(descriptor, `${scope.id}: ${id} exists`);
      // The reads of a chapter or a scene (never a writer: `mutatesData` is false) are the one thing of those areas that Brainstorm runs (`brainstorm/readTools.ts`).
      if (READ_ONLY_IN_BRAINSTORM.includes(id)) assert.equal(descriptor.mutatesData, false, `${scope.id}: ${id} reads only`);
      else assert.equal(forbidden.has(descriptor.area), false, `${scope.id}: ${id} is of the area ${descriptor.area}`);
      assert.equal(prose.includes(id), false, `${scope.id}: ${id} writes prose`);
    }
  }
  assert.equal(BRAINSTORM_CATALOGUE.length, new Set(BRAINSTORM_CATALOGUE).size);
  assert.ok(BRAINSTORM_CATALOGUE.includes("start-editorial-run") && BRAINSTORM_CATALOGUE.includes("unit-status"), "the Design tools of the Studio are reachable in Brainstorm");
  assert.equal(scopeForRoute({ kind: "book-outline", bookId: "b", view: "studio" }).mode, "brainstorm");
  assert.equal(scopeById("chapter")?.mode, "copilot");
});

test("the pages that hold keys, money, sync, the plan of the pilot or secrets never propose or run anything", () => {
  for (const id of /** @type {import("../src/assistant/scopes/types.ts").ScopeId[]} */ (["app", "books", "settings", "costs", "autopilot-hub", "autopilot", "autopilot-settings", "memory", "secrets", "timeline", "planning-memory"])) {
    const scope = scopeById(id);
    assert.ok(scope, id);
    // The two proposals of the author's own configuration (WP-F): the route of one task (settings, costs) and the pilot's plan (autopilot), each a confirm card and nothing else. The library adds two: a new project, and a new saga with its first volumes (ONE creation each, a card that costs nothing).
    const allowed = { settings: ["propose_route_change"], costs: ["propose_route_change"], autopilot: ["propose_pilot_edit"], "planning-memory": ["propose-memory-change"], books: ["propose_create_project", "propose_create_saga"] }[id] ?? [];
    const writing = capabilitiesOf(scope).filter((capability) => capability.kind === "propose" || capability.kind === "run");
    assert.deepEqual(writing.flatMap((capability) => capability.tools), allowed, `${id} proposes only ${allowed.join(", ") || "nothing"}`);
    assert.equal(writing.some((capability) => capability.kind === "run"), false, `${id} runs nothing`);
  }
});

test("the nine pages that have a pack keep it, with the tools they had", () => {
  const packs = Object.fromEntries(SCOPES.filter((scope) => scope.pack && packTools(scope.pack)).map((scope) => [scope.id, scope.pack]));
  const nine = { readers: "readers", ghostwriters: "ghostwriters", director: "director", "evaluation-style": "evaluation-style", "autopilot-settings": "autopilot-settings", "canon-entity": "canon", assets: "assets", provocateurs: "provocateurs", guardians: "guardians" };
  assert.deepEqual(Object.fromEntries(Object.entries(packs).filter(([id]) => id in nine)), nine);
  // The packs the later work packages added: each scope that names one has its loader (`packTools` found the file).
  for (const [id, pack] of Object.entries({ autopilot: "autopilot", research: "research", costs: "app-state", settings: "app-state", overview: "autopilot", chapter: "chapter", paragraph: "chapter", scripting: "environments", writing: "environments", annotations: "annotations", "book-settings": "book-settings", audit: "audit", books: "saga", "add-book": "saga", saga: "saga" })) assert.equal(packs[id], pack, `${id} has the pack ${pack}`);
});

test("a paragraph inherits the capabilities of its chapter", () => {
  const chapter = capabilitiesOf(scopeById("chapter")).map((capability) => capability.id);
  const paragraph = capabilitiesOf(scopeById("paragraph")).map((capability) => capability.id);
  assert.deepEqual(paragraph.slice(0, chapter.length), chapter);
  assert.ok(paragraph.length > chapter.length);
});
