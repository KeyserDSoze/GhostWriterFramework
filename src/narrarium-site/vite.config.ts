import { defineConfig, normalizePath, type Rollup } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { createRequire } from "module";
import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";
import { BOOT_SCRIPT_PLACEHOLDER, BOOT_SPLASH_PLACEHOLDER, bootSplashMarkup, bootSplashScript } from "./boot/compose.ts";
import { APP_CONTENT_SECURITY_POLICY, CSP_PLACEHOLDER } from "./csp.ts";

const require = createRequire(import.meta.url);
const pkg = require("./package.json") as { version: string };

const repoName = process.env.GITHUB_REPOSITORY?.split("/")[1];
const e2eBuild = process.env.NARRARIUM_E2E_BUILD === "1";
const outputDir = e2eBuild ? "dist-e2e" : "dist";
const siteBase =
  process.env.SITE_BASE ??
  process.env.DOCS_BASE ??
  (process.env.GITHUB_ACTIONS === "true" && repoName ? `/${repoName}/` : "/");

/** What `manualChunks` may ask Rollup about the graph of the modules. */
type ModuleGraph = Rollup.ManualChunkMeta;

// Rollup's ids are the paths of the files with forward slashes, on every system.
const SOURCE_ROOT = `${normalizePath(path.resolve(__dirname, "src"))}/`;
const SHELL_ROOT = normalizePath(path.resolve(__dirname, "src/routes/AppShellRoute.tsx"));
/** The entry and the routes of a first visit that open outside the shell of the app: what they draw keeps its own chunks. */
const OUTSIDE_SHELL_ROOTS = [
  "src/main.tsx",
  "src/pages/public/PublicBasics.tsx",
  "src/pages/public/PublicDocs.tsx",
  "src/pages/public/McpPage.tsx",
  "src/components/auth/LoginScreen.tsx",
  "src/pages/GitHubOAuthCallbackPage.tsx",
  "src/routes/AuthProvidersRoute.tsx",
].map((file) => normalizePath(path.resolve(__dirname, file)));
const LUCIDE_ICON = /lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]([^\\/]+)$/;
const LUCIDE_RUNTIME = /lucide-react[\\/]dist[\\/]esm[\\/](?:createLucideIcon|Icon|defaultAttributes|shared[\\/]src[\\/]utils)\.js$/;
/** Worked out once for each build: Rollup gives every build its own graph, and with it its own `getModuleInfo`. */
const shellIconFiles = new WeakMap<ModuleGraph["getModuleInfo"], Set<string>>();

/**
 * The icons that the shell of the app draws and that nothing outside it draws (the entry, the public pages, the sign-in, the return from GitHub), by
 * the name of their file. Every icon is a module of its own, and Rollup gives a module that several pages share a chunk of its own: the icons of the
 * shell that the pages of the app draw too were sixty files in the closure of the shell, each with its name in the preload map of the entry, which
 * every route loads. Together they are one chunk: the pages of the app open inside the shell, so it is there when one of them needs one of its icons.
 * The sources import the icons by name from the package, so the names are read from their code and from the package's own list of exports.
 */
function shellIcons(graph: ModuleGraph): Set<string> {
  const known = shellIconFiles.get(graph.getModuleInfo);
  if (known) return known;
  const barrelId = [...graph.getModuleIds()].find((id) => /lucide-react[\\/]dist[\\/]esm[\\/]lucide-react\.js$/.test(id));
  const fileOf = new Map<string, string>();
  for (const match of ((barrelId && graph.getModuleInfo(barrelId)?.code) || "").matchAll(/export \{([^}]+)\} from ['"]\.\/icons\/([^'"]+)['"]/g)) {
    for (const part of match[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop();
      if (name) fileOf.set(name, match[2]);
    }
  }
  const drawnFrom = (roots: string[]): Set<string> => {
    const seen = new Set<string>();
    const icons = new Set<string>();
    const stack = [...roots];
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id) || !id.startsWith(SOURCE_ROOT)) continue;
      seen.add(id);
      const info = graph.getModuleInfo(id);
      if (!info) continue;
      for (const match of (info.code ?? "").matchAll(/import\s*\{([^}]+)\}\s*from\s*["']lucide-react["']/g)) {
        for (const part of match[1].split(",")) {
          const file = fileOf.get(part.trim().split(/\s+as\s+/)[0].trim());
          if (file) icons.add(file);
        }
      }
      stack.push(...info.importedIds);
    }
    return icons;
  };
  const outside = drawnFrom(OUTSIDE_SHELL_ROOTS);
  const icons = new Set([...drawnFrom([SHELL_ROOT])].filter((file) => !outside.has(file)));
  shellIconFiles.set(graph.getModuleInfo, icons);
  return icons;
}

export default defineConfig({
  root: path.resolve(__dirname),
  base: siteBase,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __NARRARIUM_E2E_BUILD__: JSON.stringify(e2eBuild),
  },
  plugins: [
    react(),
    {
      name: "narrarium-content-security-policy",
      transformIndexHtml: {
        order: "pre",
        handler: (html) => html.replaceAll(CSP_PLACEHOLDER, APP_CONTENT_SECURITY_POLICY),
      },
    },
    {
      name: "narrarium-boot-splash",
      transformIndexHtml: {
        order: "pre",
        handler: (html) => html.replaceAll(BOOT_SPLASH_PLACEHOLDER, () => bootSplashMarkup()).replaceAll(BOOT_SCRIPT_PLACEHOLDER, () => bootSplashScript()),
      },
    },
    {
      name: "narrarium-version-manifest",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "version.json",
          source: `${JSON.stringify({ version: pkg.version })}\n`,
        });
      },
    },
  ],
  css: {
    postcss: {
      plugins: [
        tailwindcss({ config: path.resolve(__dirname, "tailwind.config.js") }),
        autoprefixer(),
      ],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    outDir: path.resolve(__dirname, outputDir),
    emptyOutDir: true,
    manifest: true,
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      input: {
        index: path.resolve(__dirname, "index.html"),
        "msal-popup": path.resolve(__dirname, "msal-popup.html"),
        "microsoft-callback": path.resolve(__dirname, "auth/microsoft-callback.html"),
      },
      output: {
        // The text of a document is a chunk of its own (its source ends in `.md?raw`) named after the document: `doc-` says so, so that `github-sync` or
        // `repository-spec` is not taken for the feature chunks the public shell must not precache.
        chunkFileNames: (chunk) => (chunk.facadeModuleId?.endsWith(".md?raw") ? "assets/doc-[name]-[hash].js" : "assets/[name]-[hash].js"),
        manualChunks(id, graph) {
          if (!id.includes("node_modules")) return undefined;
          const icon = LUCIDE_ICON.exec(id);
          if (icon && shellIcons(graph).has(icon[1])) return "shell-icons";
          // What draws every icon goes with the framework, which every route loads: left alone, Rollup would put it in the chunk of the shell's icons
          // (with the modules a manual chunk imports), and the entry, which draws icons of its own, would load that chunk.
          if (LUCIDE_RUNTIME.test(id)) return "framework-vendor";
          if (/node_modules\/(?:react|react-dom|react-router|react-router-dom|scheduler|@remix-run)\//.test(id)) return "framework-vendor";
          if (id.includes("@octokit")) return "github-vendor";
          if (id.includes("jszip")) return "zip-vendor";
          if (/node_modules\/openai\//.test(id)) return "ai-vendor";
          return undefined;
        },
      },
    },
  },
});
