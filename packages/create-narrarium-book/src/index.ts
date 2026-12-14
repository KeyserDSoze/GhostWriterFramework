#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { stdin as input, stdout as output } from "node:process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { PAGES_WORKFLOW_PATH, buildPagesWorkflow, planPagesWorkflowUpgrade } from "narrarium-astro-reader/scaffold";
import {
  createChapter,
  createCharacterProfile,
  createParagraph,
  detectLayout,
  initializeBookRepo,
  initializeProjectRepo,
  readBook,
  seedDefaultPersonas,
  syncChapterEvaluation,
  syncChapterResume,
  syncTotalResume,
  upgradeBookRepo,
  upgradeProjectRepo,
} from "narrarium";

type ParsedArgs = {
  targetDir?: string;
  title?: string;
  author?: string;
  language?: string;
  layout?: 1 | 2;
  sample?: boolean;
  withReader?: boolean;
  noReader?: boolean;
  readerDir?: string;
  skipInstall?: boolean;
  pagesDomain?: string;
  upgrade?: boolean;
  updatePagesWorkflow?: boolean;
};

const args = parseArgs(process.argv.slice(2));
await main(args);

async function main(args: ParsedArgs) {
  if (args.upgrade) {
    await runUpgrade(args);
    return;
  }

  await runCreate(args);
}

async function runCreate(args: ParsedArgs) {
  const resolved = await resolveInputs(args);
  const targetPath = path.resolve(process.cwd(), resolved.targetDir);
  const layout = resolved.layout;

  // Layout 1 (the default): the repository is the book. Layout 2: the repository is a project and the book is `books/book_001`.
  let bookPath = targetPath;
  let bookFolder = "";
  if (layout === 2) {
    const project = await initializeProjectRepo(targetPath, {
      title: resolved.title,
      author: resolved.author || undefined,
      language: resolved.language,
      createSkills: true,
    });
    bookPath = project.bookRootPath;
    bookFolder = path.relative(targetPath, bookPath).split(path.sep).join("/");
    await writeProjectReadme(targetPath, resolved.title, bookFolder);
  } else {
    await initializeBookRepo(targetPath, {
      title: resolved.title,
      author: resolved.author || undefined,
      language: resolved.language,
      createSkills: true,
    });
  }

  await seedDefaultPersonas(bookPath, resolved.language);

  let readerPath = "";
  let readerInstalled = false;

  if (resolved.withReader) {
    const readerDir = path.join(targetPath, resolved.readerDir);
    const readerBookRoot = path.relative(readerDir, bookPath) || ".";
    readerPath = await runReaderScaffold(readerDir, readerBookRoot, `${slugifyForPackage(resolved.title)}-reader`, resolved.pagesDomain);
    await writeRootPackageJson(targetPath, resolved.title, resolved.readerDir, bookFolder);
    await writeRootScriptLedgerScript(targetPath, resolved.readerDir, bookFolder);
    await writeRootPagesWorkflow(targetPath, resolved.readerDir, resolved.pagesDomain, readerBookRoot);
    if (!resolved.skipInstall) {
      installNodeDependencies(readerPath);
      readerInstalled = true;
    }
  }

  if (resolved.sample) {
    await createCharacterProfile(bookPath, {
      name: "Lyra Vale",
      roleTier: "main",
      storyRole: "protagonist",
      speakingStyle: "Measured, observant, and precise. She rarely wastes words and often hides emotion behind controlled language.",
      backgroundSummary: "Raised around trade routes and political intrigue, Lyra learned early how to read rooms, hide motives, and survive by listening harder than everyone else.",
      functionInBook: "Primary viewpoint anchor for the opening movement and the reader's first sustained window into the world.",
      age: 29,
      occupation: "Broker of information",
      origin: "Gray Harbor",
      firstImpression: "Competent, composed, and hard to read.",
      traits: ["observant", "guarded", "adaptable"],
      desires: ["protect her leverage", "learn the truth behind the missing archive"],
      fears: ["becoming predictable", "failing the few people she trusts"],
      relationships: ["Has unfinished history with the Night Syndicate.", "Treats alliances as temporary until proven otherwise."],
      arc: "Moves from strategic distance toward costly emotional commitment.",
      internalConflict: "She wants intimacy but trusts control more than honesty.",
      externalConflict: "Several factions want the same information she is trying to bury and decode.",
    });

    await createChapter(bookPath, {
      number: 1,
      title: "The Arrival",
      frontmatter: {
        summary: "Lyra returns to Gray Harbor and realizes the city is already waiting for her.",
        pov: ["character:lyra-vale"],
      },
    });

    await createParagraph(bookPath, {
      chapter: "chapter:001-the-arrival",
      number: 1,
      title: "At The Gate",
      frontmatter: {
        summary: "Lyra arrives at the city gate and notices the altered guard routine.",
        viewpoint: "character:lyra-vale",
      },
      body: [
        "Gray Harbor had changed its posture.",
        "",
        "The walls were the same color as memory, but the men on the gate no longer looked bored. They watched the road like they expected a confession to come walking out of the fog.",
        "",
        "Lyra slowed before the archway and let the city study her first.",
      ].join("\n"),
    });

    await syncChapterResume(bookPath, "chapter:001-the-arrival");
    await syncChapterEvaluation(bookPath, "chapter:001-the-arrival");
    await syncTotalResume(bookPath);
  }

  const manuscriptDepsInstalled = !resolved.skipInstall && installManuscriptDependencies(targetPath);

  output.write(
    [
      layout === 2 ? `Narrarium project created at ${targetPath} (layout 2: the first book is in ${bookFolder})` : `Narrarium book created at ${targetPath}`,
      "",
      "Next steps:",
      `- Open the repo in OpenCode and enable the local MCP server`,
      `- Run \`npm run build\` in the Narrarium Framework repo if you changed the framework`,
      layout === 2
        ? `- Use \`init_project\` only for new repos; this repo is already initialized. With the MCP tools pass rootPath=${targetPath} and bookFolder=${path.basename(bookPath)}`
        : `- Use \`init_book_repo\` only for new repos; this repo is already initialized`,
      `- Point the reader to this book with NARRARIUM_BOOK_ROOT=${bookPath}`,
      ...(readerPath ? [`- Reader scaffold created at ${readerPath}`] : []),
      ...(readerInstalled ? ["- Reader dependencies were installed automatically"] : []),
      ...(readerPath ? ["- From the repository root you can now run `npm run dev`, `npm run build`, or `npm run export:epub`"] : []),
      ...(readerPath ? ["- `npm run dev` watches the book files, refreshes the EPUB, and reloads the site while you write"] : []),
      ...(readerPath ? ["- The generated reader already includes auto-EPUB export and a GitHub Pages workflow"] : []),
      ...(resolved.pagesDomain ? [`- GitHub Pages custom domain preset: https://${resolved.pagesDomain}`] : []),
      "",
      "Manuscript export (.docx for editors):",
      ...(manuscriptDepsInstalled
        ? ["- Python manuscript dependencies installed automatically"]
        : ["- Install Python dependencies: `pip install -r scripts/requirements-manuscript.txt`"]),
      "- Build manuscript in VS Code: Ctrl+Shift+B (default build task)",
      "- Or run manually: `python scripts/build_manuscript.py`",
      "- Configure export settings in `manuscript.yaml`",
      "- Output: build/manuscript.docx (full) + build/manuscript-sample.docx (first 5 chapters)",
    ].join("\n"),
  );
}

async function runUpgrade(args: ParsedArgs) {
  const resolved = await resolveUpgradeInputs(args);
  const targetPath = path.resolve(process.cwd(), resolved.targetDir);
  const layout = await detectLayout(targetPath);
  if (layout.schema === "unsupported") {
    throw new Error(`project.md in ${targetPath} cannot be used (${layout.reason === "newer_schema" ? "it is of a newer schema: update Narrarium" : "it cannot be read"}): ${layout.problems.join("; ")}.`);
  }
  const project = layout.schema === 2 ? layout.manifest : null;
  // Layout 2: the tooling is upgraded once at the root and each book in its own folder; the reader keeps pointing at its book.
  const upgrade = project ? await upgradeProjectRepo(targetPath, { createSkills: true }) : await upgradeBookRepo(targetPath, { createSkills: true });
  const migrated = (upgrade as { migrated?: string[] }).migrated ?? [];
  const firstBookPath = project?.books[0] ? path.join(targetPath, "books", project.books[0].folder) : targetPath;
  const book = project ? null : await readBook(targetPath);
  const title = project?.title ?? book?.frontmatter.title ?? path.basename(targetPath);

  let readerPath = "";
  let readerInstalled = false;
  let pagesWorkflowNotes: string[] = [];

  if (resolved.withReader) {
    const readerDir = path.join(targetPath, resolved.readerDir);
    const readerBookRoot = inferReaderBookRoot(readerDir, project ? firstBookPath : targetPath);
    const readerPackageName = inferReaderPackageName(targetPath, resolved.readerDir, title);
    const pagesDomain = resolved.pagesDomain ?? inferReaderPagesDomain(targetPath, resolved.readerDir);
    const bookFolder = project ? path.relative(targetPath, firstBookPath).split(path.sep).join("/") : "";
    readerPath = await runReaderScaffold(readerDir, readerBookRoot, readerPackageName, pagesDomain);
    await writeManagedRootPackageJson(targetPath, title, resolved.readerDir, bookFolder);
    await writeManagedRootScriptLedgerScript(targetPath, resolved.readerDir, bookFolder);
    pagesWorkflowNotes = await writeManagedRootPagesWorkflow(targetPath, resolved.readerDir, pagesDomain, Boolean(args.updatePagesWorkflow), project ? readerBookRoot : undefined);
    if (!resolved.skipInstall) {
      installNodeDependencies(readerPath);
      readerInstalled = true;
    }
  }

  const manuscriptDepsInstalled = !resolved.skipInstall && installManuscriptDependencies(targetPath);

  output.write(
    [
      `Narrarium ${project ? "project" : "book"} upgraded at ${targetPath}`,
      upgrade.created.length > 0 ? `- Created missing scaffold files: ${upgrade.created.join(", ")}` : "- No scaffold files were missing.",
      upgrade.updated.length > 0 ? `- Updated managed files: ${upgrade.updated.join(", ")}` : "- Managed repo files were already up to date.",
      migrated.length > 0
        ? `- Migrated story prose links to plain-text canon mentions: ${migrated.join(", ")}`
        : "- No legacy story prose links needed migration.",
      ...(readerPath ? [`- Reader scaffold upgraded at ${readerPath}`] : ["- Reader scaffold not touched. Pass `--with-reader` to refresh it too."]),
      ...(readerInstalled ? ["- Reader dependencies were reinstalled automatically"] : []),
      ...pagesWorkflowNotes,
      ...(manuscriptDepsInstalled ? ["- Python manuscript dependencies installed/updated automatically"] : []),
      "",
      "Next steps:",
      "- Reopen OpenCode in this repo so the updated commands and plugins load",
      "- Run `/resume-book` in a fresh session if you want to restart from repo state",
      ...(resolved.withReader ? ["- Run `npm run dev` from the repository root to verify the reader still behaves as expected"] : []),
      "",
      "Manuscript export (.docx for editors):",
      ...(!manuscriptDepsInstalled
        ? ["- Install Python dependencies: `pip install -r scripts/requirements-manuscript.txt`"]
        : []),
      "- Build manuscript in VS Code: Ctrl+Shift+B (default build task)",
      "- Or run manually: `python scripts/build_manuscript.py`",
      "- Configure export settings in `manuscript.yaml`",
      "- Output: build/manuscript.docx (full) + build/manuscript-sample.docx (first 5 chapters)",
    ].join("\n"),
  );
}

async function resolveInputs(args: ParsedArgs) {
  if (args.targetDir && args.title && args.language) {
    return {
      targetDir: args.targetDir,
      title: args.title,
      author: args.author ?? "",
      language: args.language,
      layout: args.layout ?? 1,
      sample: Boolean(args.sample),
        withReader: args.noReader ? false : args.withReader ?? true,
        readerDir: args.readerDir ?? "reader",
        skipInstall: Boolean(args.skipInstall),
        pagesDomain: args.pagesDomain,
      };
  }

  if (!input.isTTY || !output.isTTY) {
    throw new Error("Missing required arguments. Use create-narrarium-book <dir> --title <title> --language <lang> [--author <name>] [--layout 1|2] [--sample] [--with-reader|--no-reader] [--reader-dir <name>] [--pages-domain <domain>], or create-narrarium-book --upgrade <dir>.");
  }

  const rl = createInterface({ input, output });
  try {
    const targetDir = (args.targetDir ?? (await rl.question("Target folder: "))) || "my-book";
    const title = args.title ?? (await rl.question("Book title: "));
    const author = args.author ?? (await rl.question("Author (optional): "));
    const language = args.language ?? ((await rl.question("Language [en]: ")) || "en");
    const sampleAnswer = await rl.question("Create sample content? [y/N]: ");
    const readerAnswer = await rl.question("Scaffold Astro reader too? [Y/n]: ");
    const wantsReader = args.noReader
      ? false
      : readerAnswer.trim()
        ? /^y(es)?$/i.test(readerAnswer.trim())
        : args.withReader ?? true;
    const readerDir = wantsReader
      ? (await rl.question("Reader folder [reader]: ")) || args.readerDir || "reader"
      : args.readerDir ?? "reader";
    const installAnswer = wantsReader ? await rl.question("Install reader dependencies now? [Y/n]: ") : "n";
    const pagesDomain = wantsReader ? ((await rl.question("GitHub Pages custom domain (optional): ")) || args.pagesDomain || undefined) : undefined;
    return {
      targetDir,
      title,
      author,
      language,
      layout: args.layout ?? 1,
      sample: /^y(es)?$/i.test(sampleAnswer.trim()) || Boolean(args.sample),
      withReader: wantsReader,
      readerDir,
      skipInstall: wantsReader ? /^n(o)?$/i.test(installAnswer.trim()) || Boolean(args.skipInstall) : true,
      pagesDomain,
    };
  } finally {
    rl.close();
  }
}

async function resolveUpgradeInputs(args: ParsedArgs) {
  if (args.targetDir) {
    const targetPath = path.resolve(process.cwd(), args.targetDir);
    const readerDir = args.readerDir ?? "reader";
    return {
      targetDir: args.targetDir,
      withReader: args.noReader ? false : args.withReader ?? existsSync(path.join(targetPath, readerDir)),
      readerDir,
      skipInstall: Boolean(args.skipInstall),
      pagesDomain: args.pagesDomain,
    };
  }

  if (!input.isTTY || !output.isTTY) {
    throw new Error("Missing target directory. Use create-narrarium-book --upgrade <dir> [--with-reader|--no-reader] [--reader-dir <name>] [--no-install] [--pages-domain <domain>] [--update-pages-workflow].");
  }

  const rl = createInterface({ input, output });
  try {
    const targetDir = (await rl.question("Repo folder to upgrade [.]: ")) || ".";
    const targetPath = path.resolve(process.cwd(), targetDir);
    const defaultReaderDir = args.readerDir ?? "reader";
    const hasReader = existsSync(path.join(targetPath, defaultReaderDir));
    const readerAnswer = await rl.question(`Upgrade Astro reader too? [${hasReader ? "Y/n" : "y/N"}]: `);
    const wantsReader = args.noReader
      ? false
      : readerAnswer.trim()
        ? /^y(es)?$/i.test(readerAnswer.trim())
        : args.withReader ?? hasReader;
    const readerDir = wantsReader ? ((await rl.question(`Reader folder [${defaultReaderDir}]: `)) || defaultReaderDir) : defaultReaderDir;
    const installAnswer = wantsReader ? await rl.question("Install reader dependencies after upgrade? [Y/n]: ") : "n";
    const pagesDomain = wantsReader ? ((await rl.question("GitHub Pages custom domain (optional, blank keeps current): ")) || args.pagesDomain || undefined) : undefined;
    return {
      targetDir,
      withReader: wantsReader,
      readerDir,
      skipInstall: wantsReader ? /^n(o)?$/i.test(installAnswer.trim()) || Boolean(args.skipInstall) : true,
      pagesDomain,
    };
  } finally {
    rl.close();
  }
}

function parseArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = {};

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];

    if (!token.startsWith("-")) {
      if (!parsed.targetDir) parsed.targetDir = token;
      continue;
    }

    switch (token) {
      case "--title":
        parsed.title = argv[++index];
        break;
      case "--author":
        parsed.author = argv[++index];
        break;
      case "--language":
      case "--lang":
        parsed.language = argv[++index];
        break;
      case "--layout": {
        const value = argv[++index];
        if (value !== "1" && value !== "2") throw new Error(`--layout must be 1 (the repository is the book, the default) or 2 (a project with its books in books/book_001), not «${value ?? ""}».`);
        parsed.layout = value === "2" ? 2 : 1;
        break;
      }
      case "--sample":
        parsed.sample = true;
        break;
      case "--with-reader":
        parsed.withReader = true;
        break;
      case "--no-reader":
        parsed.noReader = true;
        break;
      case "--reader-dir":
        parsed.readerDir = argv[++index];
        break;
      case "--skip-install":
      case "--no-install":
        parsed.skipInstall = true;
        break;
      case "--pages-domain":
        parsed.pagesDomain = argv[++index];
        break;
      case "--upgrade":
        parsed.upgrade = true;
        break;
      case "--update-pages-workflow":
        parsed.updatePagesWorkflow = true;
        break;
      default:
        break;
    }
  }

  return parsed;
}

function slugifyForPackage(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "narrarium-book";
}

async function runReaderScaffold(targetDir: string, bookRoot: string, packageName: string, pagesDomain?: string): Promise<string> {
  const packageRoot = path.dirname(fileURLToPath(new URL("../package.json", import.meta.url)));
  const require = createRequire(import.meta.url);
  const readerCliPath = resolveReaderCliPath(require, packageRoot);
  const coreDependency = resolveCoreDependency(targetDir, packageRoot);
  const result = spawnSync(
    process.execPath,
    [
      readerCliPath,
      targetDir,
      "--book-root",
      bookRoot,
      "--package-name",
      packageName,
      "--core-dependency",
      coreDependency,
      ...(pagesDomain ? ["--pages-domain", pagesDomain] : []),
    ],
    {
      encoding: "utf8",
    },
  );

  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "Reader scaffold failed.");
  }

  return path.resolve(targetDir);
}

function installNodeDependencies(targetDir: string): void {
  const { command, args } = getNpmInstallInvocation();
  const result = spawnSync(command, args, {
    cwd: targetDir,
    stdio: "inherit",
  });

  if (result.error) {
    throw new Error(`Failed to start npm install in ${targetDir}: ${result.error.message}`);
  }

  if (result.status !== 0) {
    throw new Error(`Failed to install reader dependencies in ${targetDir}. You can rerun the starter with --no-install and then run npm install manually inside the reader folder.`);
  }
}

function getNpmInstallInvocation(): { command: string; args: string[] } {
  if (process.platform === "win32") {
    return {
      command: "cmd.exe",
      args: ["/d", "/s", "/c", "npm install"],
    };
  }

  return {
    command: "npm",
    args: ["install"],
  };
}

function installManuscriptDependencies(targetDir: string): boolean {
  const requirementsPath = path.join(targetDir, "scripts", "requirements-manuscript.txt");
  if (!existsSync(requirementsPath)) return false;

  const pythonCmd = findPythonCommand();
  if (!pythonCmd) {
    output.write(
      "\n⚠ WARNING: Python not found. Manuscript export requires Python 3.\n" +
      "  Install Python from https://www.python.org/downloads/ and then run:\n" +
      "  pip install -r scripts/requirements-manuscript.txt\n",
    );
    return false;
  }

  const pipArgs = ["-m", "pip", "install", "-r", requirementsPath, "--quiet"];
  const result = spawnSync(pythonCmd, pipArgs, {
    cwd: targetDir,
    stdio: "inherit",
  });

  if (result.status !== 0) {
    output.write(
      "\n⚠ WARNING: Failed to install Python manuscript dependencies.\n" +
      "  You can install them manually with:\n" +
      "  pip install -r scripts/requirements-manuscript.txt\n",
    );
    return false;
  }

  return true;
}

function findPythonCommand(): string | null {
  for (const cmd of ["python3", "python"]) {
    const check = process.platform === "win32"
      ? spawnSync("where", [cmd], { encoding: "utf8", stdio: "pipe" })
      : spawnSync("which", [cmd], { encoding: "utf8", stdio: "pipe" });
    if (check.status === 0) return cmd;
  }
  return null;
}

async function writeRootPackageJson(targetPath: string, title: string, readerDir: string, bookFolder = ""): Promise<void> {
  await writeFile(path.join(targetPath, "package.json"), buildRootPackageJson(title, readerDir, bookFolder), "utf8");
}

async function writeRootScriptLedgerScript(targetPath: string, readerDir: string, bookFolder = ""): Promise<void> {
  await mkdir(path.join(targetPath, "scripts"), { recursive: true });
  await writeFile(path.join(targetPath, "scripts", "sync-script-ledger.mjs"), buildRootScriptLedgerScript(readerDir, bookFolder), "utf8");
}

async function writeRootPagesWorkflow(targetPath: string, readerDir: string, pagesDomain?: string, bookRoot?: string): Promise<void> {
  const workflowDir = path.join(targetPath, ".github", "workflows");
  await mkdir(workflowDir, { recursive: true });
  await writeFile(path.join(targetPath, PAGES_WORKFLOW_PATH), buildRootPagesWorkflow(readerDir, pagesDomain, bookRoot), "utf8");
}

/** The README of a project (layout 2): what is where. Written once; never overwritten. */
async function writeProjectReadme(targetPath: string, title: string, bookFolder: string): Promise<void> {
  const readmePath = path.join(targetPath, "README.md");
  if (existsSync(readmePath)) return;
  await writeFile(
    readmePath,
    [
      `# ${title}`,
      "",
      "A Narrarium project (layout 2).",
      "",
      "- `project.md` lists the books of this repository (and its sagas).",
      `- \`${bookFolder}/\` is the book: \`book.md\`, \`chapters/\`, the canon folders, the Synopsis, the editorial and autopilot state.`,
      "- `reader/` is the reader site; its `.env` points `NARRARIUM_BOOK_ROOT` at the book.",
      "- `.github/`, `.opencode/`, `.claude/`, `.vscode/`, `scripts/` and `manuscript.yaml` are the tooling of the whole repository.",
      "",
      "With the Narrarium MCP tools pass `rootPath` = this folder and `bookFolder` = the book folder (omitted: the only book). Other books go in `books/book_002/`, `books/book_003/`, and in `project.md`.",
      "",
    ].join("\n"),
    "utf8",
  );
}

function buildRootPackageJson(title: string, readerDir: string, bookFolder = ""): string {
  const normalizedReaderDir = readerDir.split(path.sep).join("/");
  return JSON.stringify(
    {
      name: slugifyForPackage(title),
      private: true,
      scripts: {
        dev: `npm run dev --prefix ${normalizedReaderDir}`,
        build: `npm run build --prefix ${normalizedReaderDir}`,
        preview: `npm run preview --prefix ${normalizedReaderDir}`,
        "export:epub": `npm run export:epub --prefix ${normalizedReaderDir}`,
        "export:manuscript": "node scripts/run-manuscript.mjs",
        "sync:script-ledger": "node scripts/sync-script-ledger.mjs",
        doctor: `npm run doctor --prefix ${normalizedReaderDir}`,
        install: `npm install --prefix ${normalizedReaderDir}`,
      },
    },
    null,
    2,
  ) + "\n";
}

async function writeManagedRootPackageJson(targetPath: string, title: string, readerDir: string, bookFolder = ""): Promise<void> {
  await writeManagedFile(targetPath, "package.json", buildRootPackageJson(title, readerDir, bookFolder));
}

async function writeManagedRootScriptLedgerScript(targetPath: string, readerDir: string, bookFolder = ""): Promise<void> {
  await writeManagedFile(targetPath, path.join("scripts", "sync-script-ledger.mjs"), buildRootScriptLedgerScript(readerDir, bookFolder));
}

function buildRootScriptLedgerScript(readerDir: string, bookFolder = ""): string {
  const normalizedReaderDir = readerDir.split(path.sep).join("/");
  return [
    "#!/usr/bin/env node",
    "",
    'import path from "node:path";',
    'import { pathToFileURL } from "node:url";',
    "",
    `const readerDir = ${JSON.stringify(normalizedReaderDir)};`,
    "const args = process.argv.slice(2);",
    'const helpRequested = args.includes("--help") || args.includes("-h");',
    'const failOnError = args.includes("--fail-on-error");',
    'const failOnWarning = args.includes("--fail-on-warning");',
    'const rootArg = args.find((arg) => !arg.startsWith("-"));',
    "",
    "if (helpRequested) {",
    "  console.log([",
    '    "Usage: npm run sync:script-ledger -- [book-root] [--fail-on-error] [--fail-on-warning]",',
    '    "",',
    '    "Regenerates state/script-ledger.md from scripts/**/*.md without calling an AI.",',
    `    ${JSON.stringify(bookFolder ? `If book-root is omitted, ${bookFolder} (the book of this project) is used.` : "If book-root is omitted, the current working directory is used.")},`,
    '  ].join("\\n"));',
    "  process.exit(0);",
    "}",
    "",
    `const rootPath = path.resolve(rootArg ?? ${bookFolder ? JSON.stringify(bookFolder) : "process.cwd()"});`,
    "const { syncScriptLedger } = await loadNarrarium();",
    "const result = await syncScriptLedger(rootPath);",
    "",
    "console.log(`Script ledger synced at ${result.filePath}.`);",
    "console.log(`Checks: ${result.errorCount} errors, ${result.warningCount} warnings.`);",
    "",
    "// The checks of the ledger, and the live checks of the prose against the scripts (`checks`; an older core has only the ledger's).",
    "const checks = result.checks ?? result.ledger.checks;",
    "if (checks.length > 0) {",
    '  console.log("");',
    '  console.log("Issues:");',
    "  for (const check of checks) {",
    '    const location = `${check.path}${check.line ? `:${check.line}` : ""}`;',
    '    console.log(`- ${check.severity} ${check.code} ${location}: ${check.message}`);',
    "  }",
    "}",
    "",
    "if ((failOnError && result.errorCount > 0) || (failOnWarning && (result.errorCount > 0 || result.warningCount > 0))) {",
    "  process.exit(1);",
    "}",
    "",
    "async function loadNarrarium() {",
    "  try {",
    '    return await import("narrarium");',
    "  } catch {",
    "    // Book-root installs usually keep narrarium under the generated reader app.",
    "  }",
    "",
    '  const localCore = path.join(process.cwd(), readerDir, "node_modules", "narrarium", "dist", "index.js");',
    "  try {",
    "    return await import(pathToFileURL(localCore).href);",
    "  } catch (error) {",
    "    throw new Error(`Could not load narrarium. Run npm run install first, or install narrarium in this repository. Tried: ${localCore}. ${error instanceof Error ? error.message : String(error)}`);",
    "  }",
    "}",
  ].join("\n") + "\n";
}

/**
 * The Pages workflow of an existing book: written when it is missing, otherwise changed only when asked (`--update-pages-workflow`) and
 * only when it is a workflow Narrarium wrote and nobody edited (its single password secret line is kept). A workflow with edits that
 * cannot be merged is never overwritten here; the lines that differ are printed.
 */
async function writeManagedRootPagesWorkflow(targetPath: string, readerDir: string, pagesDomain: string | undefined, update: boolean, bookRoot?: string): Promise<string[]> {
  const workflowPath = path.join(targetPath, PAGES_WORKFLOW_PATH);
  const existing = await readFile(workflowPath, "utf8").catch(() => null);
  const plan = planPagesWorkflowUpgrade(existing, { readerDir: readerDir.split(path.sep).join("/"), pagesDomain, ...(bookRoot ? { bookRoot } : {}) });
  if (plan.status === "missing") {
    await writeRootPagesWorkflow(targetPath, readerDir, pagesDomain, bookRoot);
    return [`- Added ${PAGES_WORKFLOW_PATH}`];
  }
  if (plan.status === "current") return [];
  if (plan.status === "generated") {
    if (!update) {
      return [`- A newer ${PAGES_WORKFLOW_PATH} is available (the reader can be protected by several passwords kept as repository secrets). It was not changed: run the upgrade again with --update-pages-workflow to update it.`];
    }
    await writeFile(workflowPath, plan.text, "utf8");
    return [`- Updated ${PAGES_WORKFLOW_PATH}:`, ...plan.changes.map((change) => `  - ${change}`)];
  }
  return [
    `- ${PAGES_WORKFLOW_PATH} has edits Narrarium cannot merge, so it was left as it is${update ? " (--update-pages-workflow never replaces edits)" : ""}. Lines that differ from Narrarium's workflow:`,
    ...plan.customizations.map((line) => `  ${line}`),
  ];
}

async function writeManagedFile(targetRoot: string, relativePath: string, content: string): Promise<void> {
  const targetFilePath = path.join(targetRoot, relativePath);
  const existing = await readFile(targetFilePath, "utf8").catch(() => null);
  if (existing === content) {
    return;
  }

  await mkdir(path.dirname(targetFilePath), { recursive: true });
  await writeFile(targetFilePath, content, "utf8");
}

function inferReaderBookRoot(readerDir: string, targetPath: string): string {
  const readerRoot = path.resolve(readerDir);
  const fallback = path.relative(readerRoot, targetPath) || ".";
  const bookConfigCandidates = [
    path.join(readerRoot, "scripts", "book-config.mjs"),
    path.join(readerRoot, "src", "lib", "book-config.ts"),
  ];

  for (const candidate of bookConfigCandidates) {
    if (!existsSync(candidate)) continue;
    const raw = readFileSync(candidate, "utf8");
    const match = raw.match(/defaultBookRoot\s*=\s*["'`](.+?)["'`]/);
    if (match?.[1]) {
      const resolvedCandidate = path.resolve(readerRoot, match[1]);
      if (samePath(resolvedCandidate, targetPath)) {
        return match[1];
      }
    }
  }

  return fallback;
}

function samePath(left: string, right: string): boolean {
  const normalize = (value: string) => {
    const normalized = path.resolve(value).replace(/[\\/]+/g, "/");
    return process.platform === "win32" ? normalized.toLowerCase() : normalized;
  };

  return normalize(left) === normalize(right);
}

function inferReaderPackageName(targetPath: string, readerDir: string, fallbackTitle: string): string {
  const packageJsonPath = path.join(targetPath, readerDir, "package.json");
  if (existsSync(packageJsonPath)) {
    try {
      const parsed = JSON.parse(readFileSync(packageJsonPath, "utf8")) as { name?: string };
      if (parsed.name?.trim()) {
        return parsed.name;
      }
    } catch {
      // fall through
    }
  }

  return `${slugifyForPackage(fallbackTitle)}-reader`;
}

function inferReaderPagesDomain(targetPath: string, readerDir: string): string | undefined {
  const cnamePath = path.join(targetPath, readerDir, "public", "CNAME");
  if (!existsSync(cnamePath)) {
    return undefined;
  }

  const value = readFileSync(cnamePath, "utf8").trim();
  return value || undefined;
}

function buildRootPagesWorkflow(readerDir: string, pagesDomain?: string, bookRoot?: string): string {
  // The workflow GitHub runs for a book: the reader package writes it, with the reader passwords read from the repository's secrets.
  return buildPagesWorkflow({ readerDir: readerDir.split(path.sep).join("/"), pagesDomain, ...(bookRoot && bookRoot !== ".." ? { bookRoot } : {}) });
}

function resolveReaderCliPath(require: NodeRequire, packageRoot: string): string {
  try {
    const scaffoldPath = require.resolve("narrarium-astro-reader/scaffold");
    return path.resolve(path.dirname(scaffoldPath), "cli.js");
  } catch {
    const publishedCliPath = path.resolve(packageRoot, "../narrarium-astro-reader/cli-dist/cli.js");
    if (existsSync(publishedCliPath)) {
      return publishedCliPath;
    }

    return path.resolve(packageRoot, "../astro-reader/cli-dist/cli.js");
  }
}

function resolveCoreDependency(targetDir: string, packageRoot: string): string {
  const localCorePath = path.resolve(packageRoot, "../core");
  if (isWorkspaceDevelopmentInstall(packageRoot) && existsSync(path.join(localCorePath, "package.json"))) {
    const relative = path.relative(targetDir, localCorePath).split(path.sep).join("/");
    return `file:${relative.startsWith(".") ? relative : `./${relative}`}`;
  }

  return `^${readPackageVersion(packageRoot)}`;
}

function isWorkspaceDevelopmentInstall(packageRoot: string): boolean {
  const workspacePackageJsonPath = path.resolve(packageRoot, "..", "..", "package.json");
  if (!existsSync(workspacePackageJsonPath)) {
    return false;
  }

  try {
    const parsed = JSON.parse(readFileSync(workspacePackageJsonPath, "utf8")) as { workspaces?: unknown };
    return Array.isArray(parsed.workspaces) && parsed.workspaces.includes("packages/*");
  } catch {
    return false;
  }
}

function readPackageVersion(packageRoot: string): string {
  try {
    const parsed = JSON.parse(readFileSync(path.join(packageRoot, "package.json"), "utf8")) as { version?: string };
    return parsed.version ?? "0.1.0";
  } catch {
    return "0.1.0";
  }
}
