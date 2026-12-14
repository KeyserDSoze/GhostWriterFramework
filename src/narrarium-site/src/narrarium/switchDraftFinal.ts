import {
  readFileWithSha,
  mutateTextFilesAtomically,
} from "@/github/githubClient";
import { isMap, parseDocument } from "yaml";
import { inBook, inBookItems } from "@/repository/bookLocator";
import { sha256Text } from "@/repository/safeRepositoryMutation";

export interface DraftFinalContext {
  token: string;
  owner: string;
  repo: string;
  /** The folder of the book in its repository (`BookEntry.root`): absent for a book at the root. */
  root?: string;
  branch: string;
  chapterSlug: string;
  chapterPath: string;
  paragraphNumber: number;
  /** Final paragraph markdown path (chapters/<chapter>/NNN-slug.md). */
  finalPath: string;
  /** Draft markdown path; if omitted it is where the drafts are kept: drafts/<chapter>/NNN-slug.md. */
  draftPath?: string;
  /** Paragraph title used when a header must be (re)built. */
  title: string;
}

export type SwitchOutcome =
  | { action: "promoted-to-final" }
  | { action: "promoted-to-draft" }
  | { action: "swapped" }
  | { action: "noop"; reason: "both-empty" | "source-empty" };

interface DocParts {
  path: string;
  frontmatter: Record<string, unknown>;
  /** The frontmatter as it is written (`null`: the file has none): rewritten with its keys, order and comments kept. */
  yaml: string | null;
  /** Why the frontmatter cannot be read: such a file is never rewritten, its keys would be lost. */
  error?: string;
  body: string;
  exists: boolean;
  hash: string | null;
}

function paragraphSlug(finalPath: string): string {
  return (finalPath.split("/").pop() ?? "").replace(/\.md$/i, "");
}

function splitDoc(raw: string): { fm: Record<string, unknown>; yaml: string | null; error?: string; body: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { fm: {}, yaml: null, body: raw.trim() };
  const body = (match[2] ?? "").trim();
  try {
    const document = parseDocument(match[1]);
    if (document.errors.length) return { fm: {}, yaml: match[1], error: document.errors[0].message.split("\n")[0], body };
    if (document.contents !== null && !isMap(document.contents)) return { fm: {}, yaml: match[1], error: "it is not a mapping of keys and values", body };
    const parsed = document.toJSON();
    return { fm: parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {}, yaml: match[1], body };
  } catch (error) {
    return { fm: {}, yaml: match[1], error: error instanceof Error ? error.message.split("\n")[0] : String(error), body };
  }
}

async function readDoc(ctx: DraftFinalContext, path: string): Promise<DocParts> {
  try {
    const { content } = await readFileWithSha(ctx.token, ctx.owner, ctx.repo, ctx.branch, inBook(ctx, path));
    const { fm, yaml, error, body } = splitDoc(content);
    return { path, frontmatter: fm, yaml, ...(error ? { error } : {}), body, exists: true, hash: await sha256Text(content) };
  } catch (err) {
    if (err && typeof err === "object" && "status" in err && (err as { status?: number }).status === 404) {
      return { path, frontmatter: {}, yaml: null, body: "", exists: false, hash: null };
    }
    throw err;
  }
}

function isEmpty(doc: DocParts): boolean {
  return !doc.exists || doc.body.trim().length === 0;
}

/** The canonical keys of a FINAL paragraph (with the source's ghostwriter/title); the file keeps its other keys. */
function finalFrontmatter(ctx: DraftFinalContext, slug: string, source: Record<string, unknown>): Record<string, unknown> {
  const fm: Record<string, unknown> = {
    type: "paragraph",
    id: `paragraph:${ctx.chapterSlug}:${slug}`,
    chapter: `chapter:${ctx.chapterSlug}`,
    number: ctx.paragraphNumber,
    title: (source.title as string) || ctx.title,
  };
  if (source.ghostwriter) fm.ghostwriter = source.ghostwriter;
  return fm;
}

/** The canonical keys of a DRAFT paragraph (with the source's ghostwriter/title); the file keeps its other keys. */
function draftFrontmatter(ctx: DraftFinalContext, slug: string, source: Record<string, unknown>): Record<string, unknown> {
  const fm: Record<string, unknown> = {
    type: "paragraph-draft",
    id: `draft:paragraph:${ctx.chapterSlug}:${slug}`,
    paragraph: `paragraph:${ctx.chapterSlug}:${slug}`,
    chapter: `chapter:${ctx.chapterSlug}`,
    number: ctx.paragraphNumber,
    title: (source.title as string) || ctx.title,
    canon: "draft",
  };
  if (source.ghostwriter) fm.ghostwriter = source.ghostwriter;
  return fm;
}

/**
 * The text of a file rewritten with `body`: its frontmatter keeps every key it has (the uid, the summary, the author's own keys, with their order
 * and comments), and the canonical keys of its kind are set. A file whose frontmatter cannot be read is refused: rewriting it would lose its keys.
 */
function buildDoc(target: DocParts, canonical: Record<string, unknown>, body: string): string {
  if (target.error) throw new Error(`The frontmatter of ${target.path} cannot be read (${target.error}): correct it before switching the draft and the final, or its keys would be lost.`);
  const document = parseDocument(target.yaml ?? "");
  for (const [key, value] of Object.entries(canonical)) document.set(key, value);
  return `---\n${String(document).trim()}\n---\n\n${body.trim()}\n`;
}

/**
 * Move/swap prose between a paragraph's draft and its final file.
 *
 * - If the destination is empty, the source prose is copied there (source kept intact).
 * - If both sides have prose, their bodies are swapped; each file keeps every key of its frontmatter
 *   and the canonical keys for its own type, so both remain valid draft/final files.
 * - A paragraph with no draft yet gets one in drafts/<chapter>/NNN-slug.md.
 *
 * @param direction "toFinal" moves the draft into the final; "toDraft" moves the final into the draft.
 */
export async function switchDraftAndFinal(
  ctx: DraftFinalContext,
  direction: "toFinal" | "toDraft",
): Promise<SwitchOutcome> {
  const slug = paragraphSlug(ctx.finalPath);
  const draftPath = ctx.draftPath ?? `drafts/${ctx.chapterSlug}/${slug}.md`;
  const finalPath = ctx.finalPath;

  const [draft, final] = await Promise.all([readDoc(ctx, draftPath), readDoc(ctx, finalPath)]);

  const draftEmpty = isEmpty(draft);
  const finalEmpty = isEmpty(final);

  if (draftEmpty && finalEmpty) return { action: "noop", reason: "both-empty" };

  const source = direction === "toFinal" ? draft : final;
  const dest = direction === "toFinal" ? final : draft;

  // Never overwrite a non-empty target with an empty source.
  if (isEmpty(source)) return { action: "noop", reason: "source-empty" };

  // Destination empty → promote (copy source prose, leave source intact).
  if (isEmpty(dest)) {
    if (direction === "toFinal") {
      await mutateTextFilesAtomically(ctx.token, ctx.owner, ctx.repo, ctx.branch, inBookItems(ctx, [{ path: finalPath, content: buildDoc(final, finalFrontmatter(ctx, slug, source.frontmatter), source.body), expectedCurrentHash: final.hash }]), `Promote draft to final: ${finalPath}`);
      return { action: "promoted-to-final" };
    }
    await mutateTextFilesAtomically(ctx.token, ctx.owner, ctx.repo, ctx.branch, inBookItems(ctx, [{ path: draftPath, content: buildDoc(draft, draftFrontmatter(ctx, slug, source.frontmatter), source.body), expectedCurrentHash: draft.hash }]), `Copy final to draft: ${draftPath}`);
    return { action: "promoted-to-draft" };
  }

  // Both non-empty → swap bodies, each file keeping its keys and the canonical header of its type.
  await mutateTextFilesAtomically(ctx.token, ctx.owner, ctx.repo, ctx.branch, inBookItems(ctx, [
    { path: finalPath, content: buildDoc(final, finalFrontmatter(ctx, slug, draft.frontmatter), draft.body), expectedCurrentHash: final.hash },
    { path: draftPath, content: buildDoc(draft, draftFrontmatter(ctx, slug, final.frontmatter), final.body), expectedCurrentHash: draft.hash },
  ]), `Swap draft/final: ${finalPath}`);
  return { action: "swapped" };
}
