import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { constants, existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import {
  NPM_SERVER_PACKAGE,
  NpmRegistryKeyring,
  RegistrySignatureError,
  RegistryUnreadableError,
  ReleaseUnreadableError,
  ReleaseVerificationError,
  compareSemver,
  fetchNpmAttestations,
  hasNpmPublishAttestation,
  inspectNpmRelease,
  integrityHex,
  isExactSemver,
  verifyNpmProvenance,
  verifyNpmRegistrySignatures,
  type NpmReleaseMetadata,
} from "./npm-release.js";
import { UPDATE_VERIFICATION_FILE, parseUpdateVerification, reasonText, type UpdateCheckName, type UpdateCheckRecord, type UpdateVerification } from "./update-verification.js";

export const PACKAGE_NAME = NPM_SERVER_PACKAGE;
export const MINIMUM_NODE: readonly [number, number, number] = [22, 14, 0];
/** Set in the server process started by the supervisor: only then can a client request an update. */
export const SUPERVISED_ENV = "NARRARIUM_SUPERVISED";
const MAX_CONTROL_FILE_BYTES = 16 * 1024;
const MAX_LOCKFILE_BYTES = 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type UpdateOutcome = "completed" | "failed" | "limited" | "stopping";
export const UPDATE_MESSAGES: Record<UpdateOutcome, string> = {
  completed: "Update completed.",
  failed: "The update did not succeed. The previous version is still active.",
  limited: "Limit of three supervised updates per hour reached. The active version stays; restart the supervisor when you can.",
  stopping: "The server did not stop cleanly. The active version was not replaced.",
};

export interface UpdateRequest {
  schemaVersion: 1;
  packageName: typeof PACKAGE_NAME;
  version: string;
  requestedAt: string;
  requestId: string;
  source: "client" | "admin";
}

export interface UpdateResult {
  schemaVersion: 1;
  requestId: string;
  state: "completed" | "failed";
  outcome: UpdateOutcome;
  version: string;
  fromVersion: string;
  at: string;
  message: string;
}

export interface InstallerState {
  schemaVersion: 1;
  packageName: typeof PACKAGE_NAME;
  channel: "latest";
  activeVersion: string;
  installedAt: string;
}

/** Where the highest version this data folder ever activated is recorded (next to the installer state). */
export const HIGHEST_VERSION_FILE = path.join("private", "npm-highest.json");

export interface HighestVersionRecord {
  schemaVersion: 1;
  packageName: typeof PACKAGE_NAME;
  highestVersion: string;
  recordedAt: string;
}

/** A version older than the highest one this data folder has run: never installed from npm (that would be a rollback). */
export class RollbackRefusedError extends Error {
  constructor(readonly version: string, readonly highest: string) {
    super(`Version ${version} is older than ${highest}, the highest version installed in this data folder: it is never installed from npm. To go back to a copy that is already installed here, run \`npx ${PACKAGE_NAME} rollback --to ${version}\`.`);
    this.name = "RollbackRefusedError";
  }
}

export interface ActiveRuntime {
  schemaVersion: 1;
  packageName: typeof PACKAGE_NAME;
  version: string;
  activatedAt: string;
  packageRoot: string;
  serverPath: string;
}

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface CommandOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

export type CommandRunner = (command: string, args: readonly string[], options: CommandOptions) => Promise<CommandResult>;

/**
 * An npm command that ran and failed. What npm printed is kept in `result`, for whoever must tell one failure from another (`failedOnlyForMissingAttestationKeys`);
 * the message never carries it, because the message is what clients and logs show.
 */
export class NpmCommandError extends Error {
  constructor(readonly command: string, readonly result: CommandResult) {
    super(`npm ${command} did not succeed.`);
    this.name = "NpmCommandError";
  }
}

const ANSI_ESCAPE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const NPM_ERROR_LINE = /^npm (?:error|ERR!)(?: (.*))?$/;
const NPM_NOTE_LINE = /^npm (?:warn|WARN|notice)(?: |$)/;

/**
 * Whether `npm audit signatures` failed for exactly one reason: it found no public key for the attestations of the package, `EMISSINGSIGNATUREKEY`, "<name>@<version> has
 * attestations but no corresponding public key(s) can be found". That is what an npm that expects every attested package to have an npm publish attestation (a keyed
 * one) says of a package whose only attestation is the keyless SLSA provenance; a newer npm accepts such a package. It is the failure of the npm, not of the release.
 *
 * The output (both streams, without colours, in the words of npm 7 and later) must be that code once, that message once, for exactly this package and version, and nothing
 * else but `npm warn` and `npm notice` lines, the line that says where the log is, and blank lines. Any other line, any other code, a message that goes on, the same
 * thing twice, a failure that printed nothing, or anything that is not a failed `CommandResult`: no. The message of the same code about a *registry signature* ("has a
 * registry signature with keyid … but no corresponding public key") is another failure, and is never this one.
 */
export function failedOnlyForMissingAttestationKeys(result: unknown, name: string, version: string): boolean {
  const output = result as Partial<CommandResult> | null | undefined;
  if (typeof output !== "object" || output === null || typeof output.code !== "number" || output.code === 0) return false;
  const text = [output.stdout, output.stderr].filter((part): part is string => typeof part === "string").join("\n");
  const expected = `${name}@${version} has attestations but no corresponding public key(s) can be found`;
  let codes = 0;
  let messages = 0;
  for (const raw of text.replace(ANSI_ESCAPE, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || NPM_NOTE_LINE.test(line)) continue;
    const error = NPM_ERROR_LINE.exec(line);
    if (!error) return false;
    const body = (error[1] ?? "").trim();
    if (body === "") continue;
    if (body === "code EMISSINGSIGNATUREKEY") codes += 1;
    else if (body === expected) messages += 1;
    else if (!body.startsWith("A complete log of this run can be found in:")) return false;
  }
  return codes === 1 && messages === 1;
}

export interface InstallOptions {
  /** Accept the hand-published bootstrap version, which has a registry signature but no provenance. */
  bootstrapRegistryRelease?: boolean;
  /** Where a warning goes: a release accepted although `npm audit signatures` could not finish (see `failedOnlyForMissingAttestationKeys`). One line each; never required. */
  log?: (line: string) => void;
  /**
   * Told what each check found, in the order the checks are made (the admin panel's history shows it). It only observes: what is checked, and what is decided, is the same with it and
   * without it, and one that throws changes nothing.
   */
  report?: (check: UpdateCheckRecord) => void;
}

/** A log that is closed or broken never undoes an install that was accepted. */
function tell(log: ((line: string) => void) | undefined, line: string): void {
  try {
    log?.(line);
  } catch {
    // Nothing else to tell it to.
  }
}

/** Tell what a check found. An observer that is closed or broken never changes the install it watches. */
function noteCheck(report: ((check: UpdateCheckRecord) => void) | undefined, record: UpdateCheckRecord): void {
  try {
    report?.(record);
  } catch {
    // Nothing else to tell it to.
  }
}

/** The code npm gave for a command that failed (`npm error code EMISSINGSIGNATUREKEY`), and nothing else of what it printed. */
function npmErrorCode(result: CommandResult): string | undefined {
  for (const stream of [result.stdout, result.stderr]) {
    for (const raw of String(stream ?? "").replace(ANSI_ESCAPE, "").split(/\r?\n/)) {
      const match = /^npm (?:error|ERR!) code (E[A-Z0-9_]{2,38})\s*$/.exec(raw.trim());
      if (match) return match[1];
    }
  }
  return undefined;
}

const NPM_EXCERPT_LINES = 3;
const NPM_EXCERPT_CHARACTERS = 300;

/**
 * The last lines npm said when a command failed, as a short sentence the update history can show: the code npm gave (`E404`) and the lines of `npm error` that tell what went wrong
 * (`404 Not Found - GET https://registry.npmjs.org/narrarium-server/-/narrarium-server-0.2.7.tgz`). Colours, the line that says where npm's log is, the lines of a stack, bare `npm error`
 * lines and anything that looks like a credential or a path of this machine are left out; what is kept is cut to the end (the last lines are the ones that matter).
 */
function npmFailureLines(result: CommandResult): { code?: string; lines: string[] } {
  const lines: string[] = [];
  let code: string | undefined;
  for (const stream of [result.stdout, result.stderr]) {
    for (const raw of String(stream ?? "").replace(ANSI_ESCAPE, "").split(/\r?\n/)) {
      const match = NPM_ERROR_LINE.exec(raw.trim());
      if (!match) continue;
      const body = (match[1] ?? "").trim();
      if (!body) continue;
      const coded = /^code (E[A-Z0-9_]{2,38})$/.exec(body);
      if (coded) {
        code ??= coded[1];
        continue;
      }
      if (/^(?:A complete log|\s*at |errno |syscall |path |dest |Log files? )/i.test(body) || /^[{}]/.test(body) || /^(?:code|syscall|errno): /.test(body)) continue;
      if (/^\d{3}$/.test(body) || /^\d{3}\s+(?:Note that you can also install from a|tarball, folder, http url, or git url)/.test(body)) continue;
      lines.push(body);
    }
  }
  return { ...(code ? { code } : {}), lines };
}

export function npmFailureExcerpt(result: CommandResult): { code?: string; text: string } {
  const { code, lines } = npmFailureLines(result);
  const redacted = lines.slice(-NPM_EXCERPT_LINES).map((line) => line
    .replace(/(\/\/)[^\s/@]+(?::[^\s/@]*)?@/g, "$1")
    .replace(/(?:_authToken|_auth|_password|token)\s*[=:]\s*\S+/gi, "[removed]")
    .replace(/\b(?:Bearer|Basic)\s+\S+/gi, "[removed]")
    .replace(/(^|\s)(\/[^\s/]+(?:\/[^\s/]+)+)/g, "$1[path]")
    .replace(/\b[A-Za-z0-9_+=-]{40,}\b/g, "[removed]"));
  let text = redacted.join(" | ");
  if (text.length > NPM_EXCERPT_CHARACTERS) text = `...${text.slice(-(NPM_EXCERPT_CHARACTERS - 3))}`;
  return { ...(code ? { code } : {}), text };
}

/**
 * Whether an install failed the way a release that the registry announced a moment ago does while its tarball has not reached every server of the registry yet: `404` for the tarball
 * (or the version) of exactly this version of this package. Any other failure (a network error, a 500, a 404 for something else) is not retried.
 */
export function looksLikeRegistryPropagation(result: CommandResult, name: string, version: string): boolean {
  const { code, lines } = npmFailureLines(result);
  const text = lines.join("\n");
  if (code !== "E404" && !/\b404\b/.test(text)) return false;
  return text.includes(`${name}-${version}.tgz`) || text.includes(`${name}@${version}`);
}

/**
 * How a check that did not pass says it: `refused` (it looked and said no), `unreadable` (what it checks against could not be read), or `failed` (something went wrong that is not a verdict).
 * The server's own words are kept for a refused signature or provenance, a version that is too old and a registry that could not be read; for npm only the code it gave. Never what npm
 * printed, a path, or what a registry said.
 */
export function failedCheck(check: UpdateCheckName, error: unknown): UpdateCheckRecord {
  if (error instanceof ReleaseUnreadableError || error instanceof RegistryUnreadableError) return { check, result: "unreadable", reason: reasonText(error.message) };
  if (error instanceof ReleaseVerificationError || error instanceof RegistrySignatureError || error instanceof RollbackRefusedError) return { check, result: "refused", reason: reasonText(error.message) };
  if (error instanceof NpmCommandError) {
    if (check === "install") {
      const { code, text } = npmFailureExcerpt(error.result);
      return { check, result: "failed", ...(text ? { reason: reasonText(text) } : {}), ...(code ? { code } : {}) };
    }
    if (check !== "audit-signatures") return { check, result: "failed" };
    const code = npmErrorCode(error.result);
    return { check, result: "refused", ...(code ? { code } : {}) };
  }
  // The installer's own fixed refusals (metadata that is not valid, a tarball that is not the one announced, a copy that differs); a failure of the file system is not a verdict.
  const system = typeof (error as { code?: unknown } | null)?.code === "string";
  return !system && (check === "metadata" || check === "integrity" || check === "package") ? { check, result: "refused" } : { check, result: "failed" };
}

const auditToleratedWarning = (version: string): string => `Warning: npm audit signatures could not finish for ${PACKAGE_NAME}@${version}: this npm refuses a release that has an SLSA provenance but no npm publish attestation (a newer npm accepts it). The release was accepted because the server verified its npm registry signature and its SLSA provenance itself.`;

export interface RuntimeInstallerOptions {
  dataRoot: string;
  npmBinary?: string;
  runner?: CommandRunner;
  /** The environment npm's own is derived from (default: this process's). */
  environment?: NodeJS.ProcessEnv;
  /** How the registry's attestations are read (default: this process's `fetch`). */
  fetch?: typeof fetch;
  now?: () => Date;
  uuid?: () => string;
  /** How long to wait before the one retry of an install whose tarball the registry does not serve yet (default 60 s). */
  propagationRetryMs?: number;
  /** Waits (default: a timer); tests do not wait. */
  sleep?: (ms: number) => Promise<void>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function validIso(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 40) return false;
  const date = new Date(value);
  return !Number.isNaN(date.valueOf()) && date.toISOString() === value;
}

export function assertExactSemver(value: unknown): asserts value is string {
  if (!isExactSemver(value)) throw new Error("Not a valid version: an exact semver version is required.");
}

export function assertSupportedNode(version = process.versions.node): void {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  const parsed = match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
  let ok = Boolean(parsed);
  if (parsed) {
    for (let index = 0; index < 3; index += 1) {
      if (parsed[index] !== MINIMUM_NODE[index]) {
        ok = parsed[index] > MINIMUM_NODE[index];
        break;
      }
    }
  }
  if (!ok) throw new Error(`Node.js ${MINIMUM_NODE.join(".")} or newer is required (this is ${version}).`);
}

/** Where the server keeps its data unless `--data-root` or NARRARIUM_SERVER_HOME says otherwise. */
export function defaultDataRoot(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  const paths = platform === "win32" ? path.win32 : path.posix;
  if (env.NARRARIUM_SERVER_HOME?.trim()) return paths.resolve(env.NARRARIUM_SERVER_HOME.trim());
  if (platform === "win32") return paths.resolve(env.APPDATA ?? paths.join(homedir(), "AppData", "Roaming"), "Narrarium", "server");
  if (platform === "darwin") return paths.resolve(env.HOME ?? homedir(), "Library", "Application Support", "Narrarium Server");
  const xdg = env.XDG_DATA_HOME;
  return paths.resolve(xdg && xdg.startsWith("/") ? xdg : paths.join(env.HOME ?? homedir(), ".local", "share"), "narrarium-server");
}

const NETWORK_AND_SYSTEM_VARIABLES = [
  "PATH", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "SystemRoot", "WINDIR", "ComSpec", "PATHEXT", "TEMP", "TMP",
  "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy",
  "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS",
];

/** npm runs with a minimal environment: no tokens, no install scripts. */
export function sanitizedNpmEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { NPM_CONFIG_IGNORE_SCRIPTS: "true", NPM_CONFIG_UPDATE_NOTIFIER: "false" };
  for (const name of NETWORK_AND_SYSTEM_VARIABLES) if (source[name] !== undefined) env[name] = source[name];
  return env;
}

/** Where the server keeps what its npm runs need, so that none of it comes from the owner's account. */
export const NPM_PRIVATE_FOLDER = path.join("private", "npm-home");

/**
 * The environment of an npm child. npm's configuration reaches it by command line only, so no `npm_config_*` variable
 * (whatever its case) is left; the home folders point at an empty private folder, and the variables that would lead
 * npm back to the owner's files are gone.
 */
export function npmChildEnvironment(source: NodeJS.ProcessEnv, home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(sanitizedNpmEnvironment(source))) if (value !== undefined && !/^npm_config_/i.test(name)) env[name] = value;
  for (const name of ["HOMEDRIVE", "HOMEPATH", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"]) delete env[name];
  for (const name of ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA"]) env[name] = home;
  return env;
}

/** The private world of one npm run: its own empty configuration files and working folder, a shared private cache and home. */
export interface NpmSandbox {
  /** Removed when the run is over. */
  run: string;
  home: string;
  cache: string;
  userconfig: string;
  globalconfig: string;
  /** The working folder: empty, and npm's prefix for commands that have none of their own. */
  work: string;
}

async function prepareNpmSandbox(dataRoot: string): Promise<NpmSandbox> {
  const base = path.join(dataRoot, NPM_PRIVATE_FOLDER);
  const home = path.join(base, "home");
  const cache = path.join(base, "cache");
  // Not a UUID: npm hides paths that look like one in its own output, which would make `npm config list` unreadable.
  const run = path.join(base, `run-${randomBytes(8).toString("hex")}`);
  const work = path.join(run, "work");
  for (const directory of [base, home, cache, work]) await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") await fs.chmod(base, 0o700);
  const userconfig = path.join(run, "userconfig");
  const globalconfig = path.join(run, "globalconfig");
  // Fresh, empty and new for every run: nothing that was ever written elsewhere is read back, and no link is followed.
  for (const file of [userconfig, globalconfig]) await fs.writeFile(file, "", { flag: "wx", mode: 0o600 });
  return { run, home, cache, userconfig, globalconfig, work };
}

export function parseUpdateRequest(value: unknown): UpdateRequest {
  if (!isPlainObject(value) || !exactKeys(value, ["schemaVersion", "packageName", "version", "requestedAt", "requestId", "source"])) throw new Error("Not a valid update request.");
  assertExactSemver(value.version);
  if (value.schemaVersion !== 1 || value.packageName !== PACKAGE_NAME || (value.source !== "client" && value.source !== "admin") || !validIso(value.requestedAt) || typeof value.requestId !== "string" || !UUID.test(value.requestId)) {
    throw new Error("Not a valid update request.");
  }
  return value as unknown as UpdateRequest;
}

export function parseUpdateResult(value: unknown): UpdateResult {
  if (!isPlainObject(value) || !exactKeys(value, ["schemaVersion", "requestId", "state", "outcome", "version", "fromVersion", "at", "message"])) throw new Error("Not a valid update result.");
  assertExactSemver(value.version);
  assertExactSemver(value.fromVersion);
  const outcome = value.outcome as UpdateOutcome;
  const consistent = value.state === "completed" ? outcome === "completed" : value.state === "failed" && (outcome === "failed" || outcome === "limited" || outcome === "stopping");
  if (value.schemaVersion !== 1 || typeof value.requestId !== "string" || !UUID.test(value.requestId) || !consistent || !validIso(value.at) || value.message !== UPDATE_MESSAGES[outcome]) {
    throw new Error("Not a valid update result.");
  }
  return value as unknown as UpdateResult;
}

export const UPDATE_REQUEST_FILE = path.join("private", "update-request.json");
export const UPDATE_RESULT_FILE = path.join("private", "update-result.json");

async function readBoundedJson(file: string, maxBytes = MAX_CONTROL_FILE_BYTES): Promise<unknown | undefined> {
  let handle: fs.FileHandle;
  try {
    const info = await fs.lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > maxBytes) throw new Error("Control file is not regular or too large.");
    handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = await handle.stat();
    if (opened.dev !== info.dev || opened.ino !== info.ino || opened.size > maxBytes) throw new Error("Control file changed while it was read.");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    const bytes = await handle.readFile();
    if (bytes.byteLength > maxBytes) throw new Error("Control file over the limit.");
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } finally {
    await handle.close();
  }
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs.rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 12 || process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(code ?? "")) throw error;
      await new Promise((done) => setTimeout(done, 15 * (attempt + 1)));
    }
  }
}

async function writeControlJson(file: string, value: unknown): Promise<void> {
  const parent = path.dirname(file);
  await fs.mkdir(parent, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") await fs.chmod(parent, 0o700);
  const data = Buffer.from(`${JSON.stringify(value)}\n`);
  if (data.byteLength > MAX_CONTROL_FILE_BYTES) throw new Error("Control file over the limit.");
  const temporary = `${file}.new-${randomUUID()}`;
  const handle = await fs.open(temporary, "wx", 0o600);
  try {
    await handle.writeFile(data);
    await handle.sync();
    await handle.close();
    await renameWithRetry(temporary, file);
  } finally {
    await handle.close().catch(() => undefined);
    await fs.unlink(temporary).catch(() => undefined);
  }
}

async function regularFile(file: string): Promise<boolean> {
  try {
    const stat = await fs.lstat(file);
    return stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function ensureDataRoot(dataRoot: string): Promise<string> {
  const root = path.resolve(dataRoot);
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("The data folder must be a regular directory.");
  if (process.platform !== "win32") await fs.chmod(root, 0o700);
  const privateDir = path.join(root, "private");
  await fs.mkdir(privateDir, { recursive: true, mode: 0o700 });
  const privateStat = await fs.lstat(privateDir);
  if (!privateStat.isDirectory() || privateStat.isSymbolicLink()) throw new Error("The private folder of the server is not safe.");
  if (process.platform !== "win32") await fs.chmod(privateDir, 0o700);
  return root;
}

/** Quote one argument for cmd.exe (only used when npm's JavaScript entry point cannot be found). */
function cmdQuote(value: string): string {
  return /^[A-Za-z0-9_@=:.,/\\+-]+$/.test(value) ? value : `"${value.replace(/"/g, '""')}"`;
}

function spawnCommand(command: string, args: readonly string[], options: CommandOptions): Promise<CommandResult> {
  return new Promise((accept, reject) => {
    const limits = { stdout: 1024 * 1024, stderr: 64 * 1024 };
    let stdout = "";
    let stderr = "";
    let settled = false;
    // A Windows .cmd script cannot be spawned without a shell: quote every argument for cmd.exe then.
    const viaShell = process.platform === "win32" && /\.cmd$/i.test(command);
    const child = viaShell
      ? spawn([command, ...args].map(cmdQuote).join(" "), { cwd: options.cwd, env: options.env, shell: true, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
      : spawn(command, [...args], { cwd: options.cwd, env: options.env, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const timer = options.timeoutMs ? setTimeout(() => child.kill("SIGKILL"), options.timeoutMs) : undefined;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      action();
    };
    child.once("error", () => finish(() => reject(new Error(`Could not run ${command}.`))));
    child.stdout?.on("data", (chunk: Buffer) => {
      if (Buffer.byteLength(stdout) + chunk.byteLength > limits.stdout) {
        child.kill("SIGKILL");
        return;
      }
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (Buffer.byteLength(stderr) + chunk.byteLength > limits.stderr) return;
      stderr += chunk.toString("utf8");
    });
    child.once("close", (code) => finish(() => accept({ code: code ?? 1, stdout, stderr })));
  });
}

/** How to run npm without a shell: on Windows, npm's JavaScript entry point next to node.exe. */
export function npmInvocation(platform: NodeJS.Platform = process.platform, execPath = process.execPath): { command: string; prefix: string[] } {
  if (platform !== "win32") return { command: "npm", prefix: [] };
  const cli = path.join(path.dirname(execPath), "node_modules", "npm", "bin", "npm-cli.js");
  return existsSync(cli) ? { command: execPath, prefix: [cli] } : { command: "npm.cmd", prefix: [] };
}

/**
 * Installs exact, verified versions of the server package under `<data>/private/npm-runtime`:
 * staging install without scripts, registry signature audit, content digest, atomic activation.
 */
export class RuntimeInstaller {
  readonly dataRoot: string;
  readonly runtimeRoot: string;
  private readonly runner: CommandRunner;
  private readonly npm: string;
  private readonly npmPrefix: string[];
  private readonly environment: NodeJS.ProcessEnv;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly uuid: () => string;
  private readonly propagationRetryMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: RuntimeInstallerOptions) {
    this.dataRoot = path.resolve(options.dataRoot);
    this.runtimeRoot = path.join(this.dataRoot, "private", "npm-runtime");
    this.runner = options.runner ?? spawnCommand;
    const npm = options.npmBinary ? { command: options.npmBinary, prefix: [] } : npmInvocation();
    this.npm = npm.command;
    this.npmPrefix = npm.prefix;
    this.environment = options.environment ?? process.env;
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => new Date());
    this.uuid = options.uuid ?? randomUUID;
    this.propagationRetryMs = options.propagationRetryMs ?? 60_000;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /**
   * One npm run, in a world of its own: empty user and global configuration files, a private cache and home, a working
   * folder that is empty (and pinned as npm's prefix, or npm would take a parent folder with a `node_modules` for a project
   * and read its `.npmrc`), no `npm_config_*` variable, no install scripts. The owner's `~/.npmrc` is never read, so its
   * tokens and registry overrides cannot reach a registry. The public registry is always the last argument.
   */
  private async runNpm(args: readonly string[], extra: { freshCache?: boolean } = {}): Promise<CommandResult> {
    const sandbox = await prepareNpmSandbox(this.dataRoot);
    try {
      // `freshCache`: nothing npm remembered of the registry is used (an empty cache of this run only, and every answer asked again).
      const cache = extra.freshCache ? path.join(sandbox.run, "cache") : sandbox.cache;
      if (extra.freshCache) await fs.mkdir(cache, { recursive: true, mode: 0o700 });
      const flags = [
        "--userconfig", sandbox.userconfig,
        "--globalconfig", sandbox.globalconfig,
        "--cache", cache,
        ...(extra.freshCache ? ["--prefer-online"] : []),
        ...(args.includes("--prefix") ? [] : ["--prefix", sandbox.work]),
        ...(args.includes("--ignore-scripts") ? [] : ["--ignore-scripts"]),
        "--no-update-notifier",
      ];
      const result = await this.runner(this.npm, [...this.npmPrefix, ...args, ...flags, "--registry=https://registry.npmjs.org"], { cwd: sandbox.work, env: npmChildEnvironment(this.environment, sandbox.home), timeoutMs: 10 * 60_000 });
      if (result.code !== 0) throw new NpmCommandError(String(args[0]), result);
      return result;
    } finally {
      await fs.rm(sandbox.run, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
    }
  }

  async latestVersion(): Promise<string> {
    await ensureDataRoot(this.dataRoot);
    const result = await this.runNpm(["view", PACKAGE_NAME, "version", "--json"]);
    let version: unknown;
    try {
      version = JSON.parse(result.stdout.trim());
    } catch {
      throw new Error("npm returned an invalid version list.");
    }
    if (Array.isArray(version) && version.length === 1) version = version[0];
    assertExactSemver(version);
    return version;
  }

  private async assertTrustedRelease(version: string, allowRegistryBootstrap = false): Promise<NpmReleaseMetadata> {
    const result = await this.runNpm(["view", `${PACKAGE_NAME}@${version}`, "--json"]);
    let metadata: unknown;
    try {
      metadata = JSON.parse(result.stdout);
    } catch {
      throw new Error("npm returned invalid package metadata.");
    }
    return inspectNpmRelease(metadata, version, allowRegistryBootstrap);
  }

  /**
   * The highest version this data folder ever activated, or `undefined` when it has activated nothing. It is the record
   * (written at every activation, never lowered) or, for a folder that predates it, the version the runtime files show.
   * A record that exists but cannot be trusted is an error: installing without it would be installing without the floor.
   */
  async highestVersion(): Promise<string | undefined> {
    const recorded = await this.readHighestRecord();
    let highest: string | undefined;
    for (const version of [recorded?.highestVersion, await this.activeVersionEvidence(), await this.installStateEvidence()]) {
      if (version !== undefined && (highest === undefined || compareSemver(version, highest) > 0)) highest = version;
    }
    return highest;
  }

  private async readHighestRecord(): Promise<HighestVersionRecord | undefined> {
    const unusable = () => new Error(`The record of the highest version installed here (${HIGHEST_VERSION_FILE}) is not valid. Delete that file to rebuild it from the runtime that is installed, then try again.`);
    let value: unknown;
    try {
      value = await readBoundedJson(path.join(this.dataRoot, HIGHEST_VERSION_FILE));
    } catch {
      throw unusable();
    }
    if (value === undefined) return undefined;
    if (!isPlainObject(value) || !exactKeys(value, ["schemaVersion", "packageName", "highestVersion", "recordedAt"]) || value.schemaVersion !== 1 || value.packageName !== PACKAGE_NAME || !isExactSemver(value.highestVersion) || !validIso(value.recordedAt)) {
      throw unusable();
    }
    return value as unknown as HighestVersionRecord;
  }

  /** What the runtime files say about what ran (never an error: an unreadable file is just no evidence). */
  private async activeVersionEvidence(): Promise<string | undefined> {
    try {
      const value = await readBoundedJson(path.join(this.runtimeRoot, "active.json"));
      return isPlainObject(value) && isExactSemver(value.version) ? value.version : undefined;
    } catch {
      return undefined;
    }
  }

  private async installStateEvidence(): Promise<string | undefined> {
    try {
      return (await this.installerState())?.activeVersion;
    } catch {
      return undefined;
    }
  }

  /** Refuses a version below the highest one this folder has run (before anything is asked of npm). */
  async assertNotRollback(version: string): Promise<void> {
    assertExactSemver(version);
    const highest = await this.highestVersion();
    if (highest !== undefined && compareSemver(version, highest) < 0) throw new RollbackRefusedError(version, highest);
  }

  /** The integrity npm recorded for the package it installed in `staging`: the one that must be the one that was judged. */
  private async stagedIntegrity(staging: string, version: string): Promise<string> {
    let lock: unknown;
    try {
      lock = await readBoundedJson(path.join(staging, "package-lock.json"), MAX_LOCKFILE_BYTES);
    } catch {
      lock = undefined;
    }
    const packages = isPlainObject(lock) && isPlainObject(lock.packages) ? lock.packages : undefined;
    const entry = packages?.[`node_modules/${PACKAGE_NAME}`];
    if (!isPlainObject(entry) || entry.version !== version || integrityHex(entry.integrity) === undefined) {
      throw new Error("npm's lockfile does not record the integrity of the package it installed: the package was not trusted.");
    }
    return entry.integrity as string;
  }

  /** The attestations npm serves for the release, read and checked against `integrity`; says whether npm's own publish attestation is among them. */
  private async verifiedAttestations(version: string, integrity: string): Promise<{ publishAttestation: boolean }> {
    const document = await fetchNpmAttestations(version, this.fetchImpl);
    verifyNpmProvenance(document, { version, integrity });
    return { publishAttestation: hasNpmPublishAttestation(document) };
  }

  async installVersion(requested: string | "latest" = "latest", options: InstallOptions = {}): Promise<ActiveRuntime> {
    assertSupportedNode();
    await ensureDataRoot(this.dataRoot);
    const version = requested === "latest" ? await this.latestVersion() : requested;
    assertExactSemver(version);
    // What each check finds is told to `options.report`; that changes nothing about what is checked or decided.
    const check = async <T>(name: UpdateCheckName, action: () => Promise<T>): Promise<T> => {
      try {
        const value = await action();
        noteCheck(options.report, { check: name, result: "passed" });
        return value;
      } catch (error) {
        noteCheck(options.report, failedCheck(name, error));
        throw error;
      }
    };
    await check("rollback", () => this.assertNotRollback(version));
    const release = await check("metadata", () => this.assertTrustedRelease(version, options.bootstrapRegistryRelease === true));
    // The registry's keys (and, only for a key that has expired, its dates) are read once for the whole run.
    const keyring = new NpmRegistryKeyring(this.fetchImpl);
    const registrySignature = (integrity: string) => verifyNpmRegistrySignatures(version, integrity, this.fetchImpl, { keyring, now: this.now });
    // Who signed it is read from the attestation (not from the metadata) before anything is downloaded ...
    const identityBefore = release.attested ? await check("provenance", () => this.verifiedAttestations(version, release.integrity)) : undefined;
    // ... and so is the registry's own signature of the tarball that was announced: the server checks it itself, the same way whatever npm this machine has.
    await check("registry-signature", () => registrySignature(release.integrity));
    await fs.mkdir(path.join(this.runtimeRoot, "versions"), { recursive: true, mode: 0o700 });
    const staging = path.join(this.runtimeRoot, `staging-${this.uuid()}`);
    const destination = path.join(this.runtimeRoot, "versions", version);
    await fs.mkdir(staging, { recursive: true, mode: 0o700 });
    try {
      await check("install", () => this.installStaged(staging, version, options));
      // What was installed is what was judged: the metadata and the installation are two reads of the registry.
      const installed = await check("integrity", async () => {
        const recorded = await this.stagedIntegrity(staging, version);
        if (integrityHex(recorded) !== integrityHex(release.integrity)) throw new Error("The package npm installed is not the one it announced: its integrity differs from the one reported before the download. Nothing was installed.");
        return recorded;
      });
      // npm still audits what it installed. One failure of it is not a verdict on the release: an npm that expects a keyed npm publish attestation from every attested
      // package refuses one that has only the keyless SLSA provenance (narrarium-server@0.1.8 was published like that). It is accepted only for such a release, when
      // npm printed nothing else, and as long as the server's own checks all pass: the provenance and the registry signature before the download and again below.
      let auditTolerated = false;
      try {
        await this.runNpm(["audit", "signatures", "--prefix", staging]);
        noteCheck(options.report, { check: "audit-signatures", result: "passed" });
      } catch (error) {
        const keyless = identityBefore !== undefined && !identityBefore.publishAttestation;
        if (!(keyless && error instanceof NpmCommandError && failedOnlyForMissingAttestationKeys(error.result, PACKAGE_NAME, version))) {
          noteCheck(options.report, failedCheck("audit-signatures", error));
          throw error;
        }
        auditTolerated = true;
        noteCheck(options.report, { check: "audit-signatures", result: "tolerated", code: "EMISSINGSIGNATUREKEY" });
      }
      // ... and again, against what was really installed, now that npm has verified that the bundle is validly signed and about it (or has not been able to).
      if (release.attested) {
        await check("provenance", async () => {
          const identityAfter = await this.verifiedAttestations(version, installed);
          if (auditTolerated && identityAfter.publishAttestation) {
            throw new ReleaseVerificationError(version, "the registry now serves an npm publish attestation that it did not serve before npm audit signatures failed: its answers differ between reads, so the release is not trusted");
          }
        });
      }
      await check("registry-signature", () => registrySignature(installed));
      const active = await check("package", async () => {
        const stagedPackage = path.join(staging, "node_modules", PACKAGE_NAME);
        await this.validateInstalledPackage(stagedPackage, version);
        if (await regularFile(path.join(destination, "package.json"))) {
          await this.validateInstalledPackage(destination, version);
          if (await this.packageDigest(destination) !== await this.packageDigest(stagedPackage)) throw new Error("A different copy of this version is already installed: it was not replaced.");
        } else {
          await renameWithRetry(stagedPackage, destination);
        }
        await this.activate(version);
        const runtime = await this.activeRuntime();
        if (!runtime) throw new Error("The activated runtime cannot be read.");
        return runtime;
      });
      if (auditTolerated) tell(options.log, auditToleratedWarning(version));
      return active;
    } finally {
      await fs.rm(staging, { recursive: true, force: true });
    }
  }

  /**
   * `npm install` of the release into `staging`. A release that the registry announced a moment ago can answer 404 for its tarball until every server of the registry has it: that one
   * failure (a 404 for exactly this tarball) is tried again once, after a minute, with nothing of the first try remembered (an empty cache, every answer asked again, an empty
   * staging folder). Any other failure, and a second one, is the failure of the install.
   */
  private async installStaged(staging: string, version: string, options: InstallOptions): Promise<CommandResult> {
    const args = ["install", "--prefix", staging, "--ignore-scripts", "--no-audit", "--no-fund", "--save-exact", "--package-lock=true", `${PACKAGE_NAME}@${version}`];
    try {
      return await this.runNpm(args);
    } catch (error) {
      if (!(error instanceof NpmCommandError) || !looksLikeRegistryPropagation(error.result, PACKAGE_NAME, version)) throw error;
      tell(options.log, `npm could not download ${PACKAGE_NAME}@${version} yet: the registry announced it but does not serve its tarball (404), as happens just after a release. Trying once more in ${Math.round(this.propagationRetryMs / 1000)} s, with nothing of this try remembered.`);
      await this.sleep(this.propagationRetryMs);
      await fs.rm(staging, { recursive: true, force: true });
      await fs.mkdir(staging, { recursive: true, mode: 0o700 });
      return this.runNpm(args, { freshCache: true });
    }
  }

  private async packageDigest(root: string): Promise<string> {
    const hash = createHash("sha256");
    let files = 0;
    let bytes = 0;
    const walk = async (directory: string, relative = ""): Promise<void> => {
      const entries = await fs.readdir(directory, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        const name = relative ? `${relative}/${entry.name}` : entry.name;
        const file = path.join(directory, entry.name);
        if (entry.isSymbolicLink()) throw new Error("npm package with links: refused.");
        if (entry.isDirectory()) {
          await walk(file, name);
          continue;
        }
        if (!entry.isFile()) throw new Error("npm package with irregular files: refused.");
        const stat = await fs.lstat(file);
        files += 1;
        bytes += stat.size;
        if (stat.size > 20 * 1024 * 1024 || files > 5000 || bytes > 80 * 1024 * 1024) throw new Error("npm package over the safety limits.");
        hash.update(JSON.stringify(name));
        hash.update("\0");
        hash.update(await fs.readFile(file));
        hash.update("\0");
      }
    };
    await walk(root);
    return hash.digest("hex");
  }

  private async validateInstalledPackage(root: string, expectedVersion: string): Promise<void> {
    const value = await readBoundedJson(path.join(root, "package.json"));
    if (!isPlainObject(value) || value.name !== PACKAGE_NAME || value.version !== expectedVersion) throw new Error("The installed npm package does not match.");
    if (!await regularFile(path.join(root, "dist", "cli.mjs")) || !await regularFile(path.join(root, "dist", "server.mjs"))) throw new Error("The installed npm package is incomplete.");
  }

  /**
   * Make an installed copy the active one. The record of the highest version is written first and never lowered, so a crash
   * in between leaves the floor above the active runtime, never below it. Only `rollbackTo` may activate below the floor.
   */
  private async activate(version: string, mode: "install" | "rollback" = "install"): Promise<void> {
    const at = this.now().toISOString();
    await this.validateInstalledPackage(path.join(this.runtimeRoot, "versions", version), version);
    const highest = await this.highestVersion();
    if (mode === "install" && highest !== undefined && compareSemver(version, highest) < 0) throw new RollbackRefusedError(version, highest);
    const record: HighestVersionRecord = { schemaVersion: 1, packageName: PACKAGE_NAME, highestVersion: highest !== undefined && compareSemver(highest, version) > 0 ? highest : version, recordedAt: at };
    await writeControlJson(path.join(this.dataRoot, HIGHEST_VERSION_FILE), record);
    await writeControlJson(path.join(this.runtimeRoot, "active.json"), { schemaVersion: 1, packageName: PACKAGE_NAME, version, activatedAt: at });
    const state: InstallerState = { schemaVersion: 1, packageName: PACKAGE_NAME, channel: "latest", activeVersion: version, installedAt: at };
    await writeControlJson(path.join(this.dataRoot, "private", "npm-install.json"), state);
  }

  /** The versions installed here, oldest first. */
  private async installedVersions(): Promise<string[]> {
    const entries = await fs.readdir(path.join(this.runtimeRoot, "versions")).catch(() => [] as string[]);
    return entries.filter(isExactSemver).sort(compareSemver);
  }

  /**
   * Go back, on purpose, to a copy that is already installed: nothing is downloaded and npm is not run. This is the only
   * way to activate a version below the highest one; the record of the highest version is not lowered by it, so updates
   * stay as strict as before.
   */
  async rollbackTo(version: string): Promise<ActiveRuntime> {
    assertSupportedNode();
    assertExactSemver(version);
    await ensureDataRoot(this.dataRoot);
    const root = path.join(this.runtimeRoot, "versions", version);
    if (!await regularFile(path.join(root, "package.json"))) {
      const installed = await this.installedVersions();
      throw new Error(`Version ${version} is not installed in this data folder, so there is nothing to go back to.${installed.length ? ` Installed: ${installed.slice(-20).join(", ")}.` : ""}`);
    }
    await this.validateInstalledPackage(root, version);
    await this.activate(version, "rollback");
    const active = await this.activeRuntime();
    if (!active) throw new Error("The activated runtime cannot be read.");
    return active;
  }

  async activeRuntime(): Promise<ActiveRuntime | undefined> {
    const value = await readBoundedJson(path.join(this.runtimeRoot, "active.json"));
    if (value === undefined) return undefined;
    if (!isPlainObject(value) || !exactKeys(value, ["schemaVersion", "packageName", "version", "activatedAt"]) || value.schemaVersion !== 1 || value.packageName !== PACKAGE_NAME || !validIso(value.activatedAt)) {
      throw new Error("The runtime state is not valid.");
    }
    assertExactSemver(value.version);
    const packageRoot = path.join(this.runtimeRoot, "versions", value.version);
    await this.validateInstalledPackage(packageRoot, value.version);
    return { ...(value as unknown as Omit<ActiveRuntime, "packageRoot" | "serverPath">), packageRoot, serverPath: path.join(packageRoot, "dist", "server.mjs") };
  }

  async installerState(): Promise<InstallerState | undefined> {
    const value = await readBoundedJson(path.join(this.dataRoot, "private", "npm-install.json"));
    if (value === undefined) return undefined;
    if (!isPlainObject(value) || !exactKeys(value, ["schemaVersion", "packageName", "channel", "activeVersion", "installedAt"]) || value.schemaVersion !== 1 || value.packageName !== PACKAGE_NAME || value.channel !== "latest" || !validIso(value.installedAt)) {
      throw new Error("The installation state is not valid.");
    }
    assertExactSemver(value.activeVersion);
    return value as unknown as InstallerState;
  }

  async writeUpdateRequest(request: UpdateRequest): Promise<void> {
    await writeControlJson(path.join(this.dataRoot, UPDATE_REQUEST_FILE), parseUpdateRequest(request));
  }

  async writeUpdateResult(result: UpdateResult): Promise<void> {
    await writeControlJson(path.join(this.dataRoot, UPDATE_RESULT_FILE), parseUpdateResult(result));
  }

  async readUpdateRequest(): Promise<UpdateRequest | undefined> {
    const value = await readBoundedJson(path.join(this.dataRoot, UPDATE_REQUEST_FILE));
    return value === undefined ? undefined : parseUpdateRequest(value);
  }

  async readUpdateResult(): Promise<UpdateResult | undefined> {
    const value = await readBoundedJson(path.join(this.dataRoot, UPDATE_RESULT_FILE));
    return value === undefined ? undefined : parseUpdateResult(value);
  }

  /** What the supervisor verified for an update, to be read with its result (the admin panel's history). Strict: what is not that is no verification. */
  async writeUpdateVerification(record: UpdateVerification): Promise<void> {
    await writeControlJson(path.join(this.dataRoot, UPDATE_VERIFICATION_FILE), parseUpdateVerification(record));
  }

  async readUpdateVerification(): Promise<UpdateVerification | undefined> {
    const value = await readBoundedJson(path.join(this.dataRoot, UPDATE_VERIFICATION_FILE));
    return value === undefined ? undefined : parseUpdateVerification(value);
  }

  async deleteMatchingUpdateRequest(expected: UpdateRequest): Promise<boolean> {
    const current = await this.readUpdateRequest();
    if (!current || JSON.stringify(current) !== JSON.stringify(expected)) return false;
    await fs.unlink(path.join(this.dataRoot, UPDATE_REQUEST_FILE));
    return true;
  }
}

export interface ChildExit {
  code: number | null;
  signal: NodeJS.Signals | null;
}

export interface ServerChildHandle {
  kill(signal: NodeJS.Signals): boolean;
  exited: Promise<ChildExit>;
}

export interface SupervisorOptions {
  installer: RuntimeInstaller;
  currentVersion: string;
  spawnChild?: (serverPath: string, dataRoot: string) => ServerChildHandle;
  /** Extra arguments for the server process (only fixed, validated flags). */
  childArgs?: readonly string[];
  pollMs?: number;
  stopTimeoutMs?: number;
  hourMs?: number;
  forwardSignals?: boolean;
  log?: (line: string) => void;
}

function childHandle(child: ChildProcess): ServerChildHandle {
  return {
    kill: (signal) => child.kill(signal),
    exited: new Promise((accept) => {
      let finished = false;
      const done = (code: number | null, signal: NodeJS.Signals | null) => {
        if (finished) return;
        finished = true;
        accept({ code, signal });
      };
      child.once("error", () => done(1, null));
      child.once("exit", done);
    }),
  };
}

export function supervisedChildEnvironment(environment: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = { [SUPERVISED_ENV]: "1", NPM_CONFIG_UPDATE_NOTIFIER: "false" };
  for (const name of [...NETWORK_AND_SYSTEM_VARIABLES, "XDG_DATA_HOME", "NARRARIUM_SERVER_HOME"]) if (environment[name] !== undefined) clean[name] = environment[name];
  return clean;
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), ms);
    })]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function defaultChild(childArgs: readonly string[]): (serverPath: string, dataRoot: string) => ServerChildHandle {
  return (serverPath, dataRoot) => childHandle(spawn(process.execPath, [serverPath, "--data-root", dataRoot, ...childArgs], {
    shell: false,
    windowsHide: false,
    stdio: "inherit",
    env: supervisedChildEnvironment(),
  } satisfies SpawnOptions));
}

async function writeUpdateFailure(installer: RuntimeInstaller, request: UpdateRequest, fromVersion: string, outcome: Exclude<UpdateOutcome, "completed">): Promise<void> {
  await installer.writeUpdateResult({ schemaVersion: 1, requestId: request.requestId, state: "failed", outcome, version: request.version, fromVersion, at: new Date().toISOString(), message: UPDATE_MESSAGES[outcome] });
}

/**
 * Write down what an update verified, before its result is written (whoever reads the result then finds it). Never allowed to fail an update: a record that cannot be written
 * leaves the update as it is, and the history says only how it ended.
 */
async function recordVerification(installer: RuntimeInstaller, request: UpdateRequest, fromVersion: string, checks: readonly UpdateCheckRecord[]): Promise<void> {
  if (!checks.length) return;
  await installer.writeUpdateVerification({ schemaVersion: 1, requestId: request.requestId, version: request.version, fromVersion, at: new Date().toISOString(), checks: checks.slice(0, 24) }).catch(() => undefined);
}

/**
 * Supervises the one server process owned by this CLI. A valid, bounded update request file is the
 * only trigger that can replace the active runtime; the supervisor never runs arbitrary commands
 * and never stops another process. At most three update restarts per hour.
 */
export async function superviseServer(options: SupervisorOptions): Promise<ChildExit> {
  assertSupportedNode();
  const installer = options.installer;
  const pollMs = options.pollMs ?? 500;
  const stopTimeoutMs = options.stopTimeoutMs ?? 30_000;
  const hourMs = options.hourMs ?? 60 * 60_000;
  const spawnChild = options.spawnChild ?? defaultChild(options.childArgs ?? []);
  const log = options.log ?? (() => undefined);
  const updateRestarts: number[] = [];
  const ignoredRequests = new Set<string>();
  let stopping = false;
  let currentChild: ServerChildHandle | undefined;
  const onSigint = () => {
    stopping = true;
    currentChild?.kill("SIGINT");
  };
  const onSigterm = () => {
    stopping = true;
    currentChild?.kill("SIGTERM");
  };
  if (options.forwardSignals !== false) {
    process.once("SIGINT", onSigint);
    process.once("SIGTERM", onSigterm);
  }
  const prune = () => {
    const cutoff = Date.now() - hourMs;
    while (updateRestarts[0] !== undefined && updateRestarts[0] < cutoff) updateRestarts.shift();
  };
  // A request is answered once. The result file says which request it answers, whatever the outcome, and it outlives the supervisor: a
  // request it already answers (the supervisor stopped since, or the removal of a completed request failed) is never acted on again.
  // The request stays on disk as it was, for diagnosis. The result of a request is read once; then it is remembered here.
  const answered = async (request: UpdateRequest): Promise<boolean> => {
    if (ignoredRequests.has(request.requestId)) return true;
    const result = await installer.readUpdateResult().catch(() => undefined);
    if (result?.requestId !== request.requestId) return false;
    ignoredRequests.add(request.requestId);
    return true;
  };
  try {
    if (!await installer.activeRuntime()) await installer.installVersion(options.currentVersion, { bootstrapRegistryRelease: true, log });
    for (;;) {
      const active = await installer.activeRuntime();
      if (!active) throw new Error("No active runtime is available.");
      currentChild = spawnChild(active.serverPath, installer.dataRoot);
      let updateRequest: UpdateRequest | undefined;
      for (;;) {
        const exited = await withTimeout(currentChild.exited, pollMs);
        if (exited !== undefined) {
          try {
            updateRequest = await installer.readUpdateRequest();
          } catch {
            updateRequest = undefined;
          }
          if (stopping || !updateRequest || await answered(updateRequest)) return exited;
          break;
        }
        try {
          const request = await installer.readUpdateRequest();
          if (!request || await answered(request)) continue;
          updateRequest = request;
          prune();
          if (updateRestarts.length >= 3) {
            await writeUpdateFailure(installer, request, active.version, "limited");
            ignoredRequests.add(request.requestId);
            continue;
          }
          try {
            await installer.assertNotRollback(request.version);
          } catch (error) {
            // Never stop a running server for a request that cannot be honoured.
            log(`Update to ${request.version} refused: ${error instanceof Error ? error.message : String(error)}`);
            await recordVerification(installer, request, active.version, [failedCheck("rollback", error)]);
            await writeUpdateFailure(installer, request, active.version, "failed").catch(() => undefined);
            ignoredRequests.add(request.requestId);
            continue;
          }
          log(`Update to ${request.version} requested: stopping the server.`);
          currentChild.kill("SIGTERM");
          const childExit = await withTimeout(currentChild.exited, stopTimeoutMs);
          if (!childExit) {
            ignoredRequests.add(request.requestId);
            await writeUpdateFailure(installer, request, active.version, "stopping");
            continue;
          }
          break;
        } catch {
          // A hostile or unreadable request never stops the running server.
        }
      }
      if (!updateRequest || stopping) return await currentChild.exited;
      prune();
      if (updateRestarts.length >= 3) {
        await writeUpdateFailure(installer, updateRequest, active.version, "limited");
        ignoredRequests.add(updateRequest.requestId);
        return await spawnChild(active.serverPath, installer.dataRoot).exited;
      }
      let installed: ActiveRuntime | undefined;
      const checks: UpdateCheckRecord[] = [];
      try {
        installed = await installer.installVersion(updateRequest.version, { log, report: (record) => void checks.push(record) });
      } catch (error) {
        log(`Update to ${updateRequest.version} failed: ${error instanceof Error ? error.message : String(error)}`);
        await recordVerification(installer, updateRequest, active.version, checks);
        await writeUpdateFailure(installer, updateRequest, active.version, "failed").catch(() => undefined);
        ignoredRequests.add(updateRequest.requestId);
      }
      if (installed) {
        log(`Updated from ${active.version} to ${installed.version}.`);
        await recordVerification(installer, updateRequest, active.version, checks);
        await installer.writeUpdateResult({ schemaVersion: 1, requestId: updateRequest.requestId, state: "completed", outcome: "completed", version: updateRequest.version, fromVersion: active.version, at: new Date().toISOString(), message: UPDATE_MESSAGES.completed }).catch(() => undefined);
        await installer.deleteMatchingUpdateRequest(updateRequest).catch(() => false);
        updateRestarts.push(Date.now());
      }
      // Restart the newly activated version, or the previous one kept by a failed install.
    }
  } finally {
    if (options.forwardSignals !== false) {
      process.off("SIGINT", onSigint);
      process.off("SIGTERM", onSigterm);
    }
  }
}
