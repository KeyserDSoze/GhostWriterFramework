import { stringify } from "yaml";
import { inBook, inBookItems, inRoot } from "@/repository/bookLocator";
import { createFileIfAbsent, createOrUpdateTextFile, loadFileContent, mutateTextFilesAtomically } from "@/github/githubClient";
import { chapterSlug, paragraphSlug } from "@/narrarium/canon";
import { commitCanonicalScriptMutation, type CanonicalScriptMutationResult } from "@/narrarium/scriptLedger";
import type { BookEntry } from "@/types/settings";

function renderMarkdown(frontmatter: Record<string, unknown>, body: string): string {
  return `---\n${stringify(frontmatter).trimEnd()}\n---\n\n${body.replace(/^\n+/, "")}\n`;
}

function paragraphSlugFromPath(path: string): string {
  return (path.split("/").pop() ?? "").replace(/\.md$/i, "");
}

export function chapterDraftArtifactPaths(slug: string): [string, string, string, string] {
  return [
    `drafts/${slug}/chapter.md`,
    `drafts/${slug}/notes.md`,
    `drafts/${slug}/ideas.md`,
    `drafts/${slug}/promoted.md`,
  ];
}

export function buildChapterDraftArtifactDocuments(input: { number: number; title: string; chapterSlug?: string; body?: string }) {
  const slug = input.chapterSlug ?? chapterSlug(input.number, input.title);
  const chapterId = `chapter:${slug}`;
  const [path, ...bucketPaths] = chapterDraftArtifactPaths(slug);
  const documents = [{
    path,
    content: renderMarkdown({ type: "chapter-draft", id: `draft:chapter:${slug}`, chapter: chapterId, number: input.number, title: input.title, canon: "draft" }, input.body?.trim() || `# ${input.title}\n\nStart the chapter draft here.\n`),
  }];
  for (const [index, bucket] of (["notes", "ideas", "promoted"] as const).entries()) {
    const title = bucket === "ideas" ? `Chapter Draft Ideas ${slug}` : bucket === "promoted" ? `Chapter Draft Promoted ${slug}` : `Chapter Draft Notes ${slug}`;
    documents.push({ path: bucketPaths[index], content: renderMarkdown({ type: "note", id: `note:chapter-draft:${bucket}:${slug}`, title, scope: "chapter-draft", bucket, chapter: chapterId }, `# ${title}\n\nKeep working material for this chapter draft here.\n`) });
  }
  return { slug, path, documents };
}

async function writeWorkspaceFile(token: string, owner: string, repo: string, branch: string, path: string, content: string, message: string, replace = false, root = "") {
  if (replace) {
    await createOrUpdateTextFile(token, owner, repo, branch, inRoot(root, path), content, message);
    return true;
  }
  return createFileIfAbsent(token, owner, repo, branch, inRoot(root, path), content, message);
}

export async function createChapterDraftArtifacts(
  token: string,
  owner: string,
  repo: string,
  branch: string,
  input: { number: number; title: string; chapterSlug?: string; body?: string; replace?: boolean; root?: string },
) {
  const slug = input.chapterSlug ?? chapterSlug(input.number, input.title);
  const chapterId = `chapter:${slug}`;
  const [path, ...bucketPaths] = chapterDraftArtifactPaths(slug);
  if (!input.replace) {
    const generated = buildChapterDraftArtifactDocuments({ number: input.number, title: input.title, chapterSlug: input.chapterSlug, body: input.body });
    await mutateTextFilesAtomically(token, owner, repo, branch, inBookItems({ root: input.root }, generated.documents.map((document) => ({ path: document.path, content: document.content, expectedCurrentHash: null }))), `Add chapter draft ${slug}`);
    return { path: generated.path, changedPaths: generated.documents.map((document) => document.path) };
  }
  const changedPaths: string[] = [];
  const primaryChanged = await writeWorkspaceFile(
    token,
    owner,
    repo,
    branch,
    path,
    renderMarkdown(
      {
        type: "chapter-draft",
        id: `draft:chapter:${slug}`,
        chapter: chapterId,
        number: input.number,
        title: input.title,
        canon: "draft",
      },
      input.body?.trim() || `# ${input.title}\n\nStart the chapter draft here.\n`,
    ),
    `Add chapter draft ${slug}`,
    input.replace,
    input.root ?? "",
  );
  if (primaryChanged) changedPaths.push(path);

  for (const [index, bucket] of (["notes", "ideas", "promoted"] as const).entries()) {
    const title =
      bucket === "ideas"
        ? `Chapter Draft Ideas ${slug}`
        : bucket === "promoted"
          ? `Chapter Draft Promoted ${slug}`
          : `Chapter Draft Notes ${slug}`;
    const bucketPath = bucketPaths[index];
    await createFileIfAbsent(
      token,
      owner,
      repo,
      branch,
      inRoot(input.root ?? "", bucketPath),
      renderMarkdown(
        {
          type: "note",
          id: `note:chapter-draft:${bucket}:${slug}`,
          title,
          scope: "chapter-draft",
          bucket,
          chapter: chapterId,
        },
        `# ${title}\n\nKeep working material for this chapter draft here.\n`,
      ),
      `Add chapter draft ${bucket} ${slug}`,
    ).then((created) => { if (created) changedPaths.push(bucketPath); }).catch(() => undefined);
  }
  return { path, changedPaths };
}

export async function createChapterResumeArtifact(
  token: string,
  owner: string,
  repo: string,
  branch: string,
  input: { chapterSlug: string; root?: string },
) {
  await createFileIfAbsent(
    token,
    owner,
    repo,
    branch,
    inRoot(input.root ?? "", `resumes/chapters/${input.chapterSlug}.md`),
    renderMarkdown(
      {
        type: "resume",
        id: `resume:chapter:${input.chapterSlug}`,
        title: `Resume ${input.chapterSlug}`,
      },
      "# Summary\n\nSummarize the chapter here.\n",
    ),
    `Add chapter resume ${input.chapterSlug}`,
  );
}

export async function createChapterEvaluationArtifact(
  token: string,
  owner: string,
  repo: string,
  branch: string,
  input: { chapterSlug: string; root?: string },
) {
  await createFileIfAbsent(
    token,
    owner,
    repo,
    branch,
    inRoot(input.root ?? "", `evaluations/chapters/${input.chapterSlug}.md`),
    renderMarkdown(
      {
        type: "evaluation",
        id: `evaluation:chapter:${input.chapterSlug}`,
        title: `Evaluation ${input.chapterSlug}`,
      },
      "# Evaluation\n\nEvaluate the chapter here.\n",
    ),
    `Add chapter evaluation ${input.chapterSlug}`,
  );
}

export async function createParagraphDraftArtifact(
  token: string,
  owner: string,
  repo: string,
  branch: string,
  input: { chapterSlug: string; number: number; title: string; paragraphSlug?: string; body?: string; replace?: boolean; root?: string },
) {
  const artifact = buildParagraphDraftArtifact(input);
  await writeWorkspaceFile(
    token,
    owner,
    repo,
    branch,
    artifact.path,
    artifact.content,
    `Add paragraph draft ${artifact.slug}`,
    input.replace,
    input.root ?? "",
  );
  return artifact.path;
}

export function buildParagraphDraftArtifact(input: { chapterSlug: string; number: number; title: string; paragraphSlug?: string; body?: string }) {
  const slug = input.paragraphSlug ?? paragraphSlug(input.number, input.title);
  const path = `drafts/${input.chapterSlug}/${slug}.md`;
  const content = renderMarkdown({ type: "paragraph-draft", id: `draft:paragraph:${input.chapterSlug}:${slug}`, paragraph: `paragraph:${input.chapterSlug}:${slug}`, chapter: `chapter:${input.chapterSlug}`, number: input.number, title: input.title, canon: "draft" }, input.body?.trim() ?? "");
  return { slug, path, content };
}

/** The stable uid in a file's frontmatter (`uid: sc-…`), when it has one. */
function frontmatterUid(raw: string): string | undefined {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw)?.[1] ?? "";
  return /^uid:\s*["']?([a-z]{2,4}-[0-9a-z]{6,32})["']?\s*$/m.exec(frontmatter)?.[1];
}

/** The uids of a scene and of its chapter (D16), read from their files; a file that cannot be read gives none. */
async function sceneIdentity(token: string, book: BookEntry, branch: string, chapterSlugValue: string, sceneSlug: string): Promise<{ sceneUid?: string; chapterUid?: string }> {
  const read = (path: string) => loadFileContent(token, book.owner, book.repo, inBook(book, path), branch).then(frontmatterUid, () => undefined);
  const [sceneUid, chapterUid] = await Promise.all([read(`chapters/${chapterSlugValue}/${sceneSlug}.md`), read(`chapters/${chapterSlugValue}/chapter.md`)]);
  return { ...(sceneUid ? { sceneUid } : {}), ...(chapterUid ? { chapterUid } : {}) };
}

export async function createParagraphScriptArtifact(
  token: string,
  book: BookEntry,
  branch: string,
  input: { chapterSlug: string; number: number; title: string; paragraphSlug?: string; location?: string; body?: string; replace?: boolean },
): Promise<CanonicalScriptMutationResult> {
  // The script follows its scene by uid when the scene has one (D16), by its path otherwise.
  const identity = await sceneIdentity(token, book, branch, input.chapterSlug, input.paragraphSlug ?? paragraphSlug(input.number, input.title));
  const artifact = buildParagraphScriptArtifact({ ...input, ...identity });
  return commitCanonicalScriptMutation({
    token,
    book,
    branch,
    message: `${input.replace ? "Update" : "Add"} script ${artifact.slug}`,
    mutations: [{ path: artifact.path, content: artifact.content, ...(input.replace ? {} : { ifAbsent: true }) }],
  });
}

export function buildParagraphScriptArtifact(
  input: { chapterSlug: string; number: number; title: string; paragraphSlug?: string; location?: string; body?: string; sceneUid?: string; chapterUid?: string },
) {
  const slug = input.paragraphSlug ?? paragraphSlug(input.number, input.title);
  const path = `scripts/${input.chapterSlug}/${slug}.md`;
  const content = renderMarkdown(
      {
        type: "script",
        id: `script:${input.chapterSlug}:${slug}`,
        chapter: `chapter:${input.chapterSlug}`,
        paragraph: `paragraph:${input.chapterSlug}:${slug}`,
        number: input.number,
        title: input.title,
        ...(input.sceneUid ? { scene_uid: input.sceneUid } : {}),
        ...(input.chapterUid ? { chapter_uid: input.chapterUid } : {}),
        location: input.location,
        tags: [],
        secret_refs: [],
        character_refs: [],
        location_refs: [],
        item_refs: [],
        faction_refs: [],
        timeline_refs: [],
        reveal_policy: {},
      },
      input.body?.trim() || `@scene_goal{Define the scene goal}\n@pov{character:todo}\nLocation: ${input.location ?? "todo"}\n[Plan the scene beats here]\n`,
    );
  return { path, content, slug };
}

export async function createParagraphEvaluationArtifact(
  token: string,
  owner: string,
  repo: string,
  branch: string,
  input: { chapterSlug: string; paragraphPath: string; root?: string },
) {
  const slug = paragraphSlugFromPath(input.paragraphPath);
  await createFileIfAbsent(
    token,
    owner,
    repo,
    branch,
    inRoot(input.root ?? "", `evaluations/paragraphs/${input.chapterSlug}/${slug}.md`),
    renderMarkdown(
      {
        type: "evaluation",
        id: `evaluation:paragraph:${input.chapterSlug}:${slug}`,
        title: `Evaluation ${input.chapterSlug} ${slug}`,
        chapter: `chapter:${input.chapterSlug}`,
        paragraph: `paragraph:${input.chapterSlug}:${slug}`,
      },
      "# Paragraph Evaluation\n\nEvaluate the paragraph here.\n",
    ),
    `Add paragraph evaluation ${slug}`,
  );
}
