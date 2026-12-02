import { matchKey } from "../lib/matchText.ts";

export interface ParagraphArtifactTarget {
  path: string;
  chapterSlug: string;
  paragraphSlug: string;
  title: string;
}

export interface ParagraphArtifactMetadata {
  title?: string;
  paragraph?: string;
}

type ParagraphArtifactKind = "draft" | "script";

/**
 * Where the companions of the paragraphs live: `drafts/<chapter>/<NNN-slug>.md` and `scripts/<chapter>/<NNN-slug>.md`, and nowhere else. The other files
 * of those folders (the chapter's own draft `chapter.md`, its notes, its ideas) belong to no paragraph.
 */
const ARTIFACT_FOLDERS: Record<ParagraphArtifactKind, string> = { draft: "drafts", script: "scripts" };

function artifactInfo(path: string, kind: ParagraphArtifactKind): { chapterSlug: string; paragraphSlug: string } | undefined {
  const match = new RegExp(`^${ARTIFACT_FOLDERS[kind]}/([^/]+)/(\\d{3}(?:-[^/]+)?)\\.md$`).exec(path);
  return match ? { chapterSlug: match[1], paragraphSlug: match[2] } : undefined;
}

function normalizedTitle(value: string): string {
  return matchKey(value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().replace(/^\d{3}(?:-|\s+)?/, ""));
}

/** Resolve paragraph companions without guessing when more than one artifact could match. */
export function resolveParagraphArtifactPaths(
  kind: ParagraphArtifactKind,
  allPaths: string[],
  targets: ParagraphArtifactTarget[],
  metadataByPath: Record<string, ParagraphArtifactMetadata>,
): Map<string, string> {
  const pathSet = new Set(allPaths);
  const candidates = allPaths.filter((path) => artifactInfo(path, kind));
  const resolved = new Map<string, string>();
  const used = new Set<string>();

  for (const target of targets) {
    const exact = `${ARTIFACT_FOLDERS[kind]}/${target.chapterSlug}/${target.paragraphSlug}.md`;
    if (pathSet.has(exact)) {
      resolved.set(target.path, exact);
      used.add(exact);
    }
  }

  function assignUnique(match: (candidate: string, target: ParagraphArtifactTarget) => boolean) {
    const availableTargets = targets.filter((target) => !resolved.has(target.path));
    const availableCandidates = candidates.filter((candidate) => !used.has(candidate));
    const matchesByTarget = new Map<string, string[]>();
    const targetCountByCandidate = new Map<string, number>();

    for (const target of targets) {
      const matches = availableCandidates.filter((candidate) => match(candidate, target));
      if (!resolved.has(target.path)) matchesByTarget.set(target.path, matches);
      for (const candidate of matches) {
        targetCountByCandidate.set(candidate, (targetCountByCandidate.get(candidate) ?? 0) + 1);
      }
    }

    for (const target of availableTargets) {
      const matches = matchesByTarget.get(target.path) ?? [];
      const candidate = matches[0];
      if (!candidate || matches.length !== 1 || targetCountByCandidate.get(candidate) !== 1) continue;
      resolved.set(target.path, candidate);
      used.add(candidate);
    }
  }

  assignUnique((candidate, target) =>
    metadataByPath[candidate]?.paragraph === `paragraph:${target.chapterSlug}:${target.paragraphSlug}`,
  );

  assignUnique((candidate, target) => {
    const info = artifactInfo(candidate, kind);
    const candidateTitle = metadataByPath[candidate]?.title ?? info?.paragraphSlug ?? "";
    const targetTitle = normalizedTitle(target.title);
    return Boolean(targetTitle) && normalizedTitle(candidateTitle) === targetTitle;
  });

  // A lone leftover in the current chapter is safe to associate even after a title rename.
  const chapterSlugs = new Set(targets.map((target) => target.chapterSlug));
  for (const chapterSlug of chapterSlugs) {
    const remainingTargets = targets.filter((target) => target.chapterSlug === chapterSlug && !resolved.has(target.path));
    const remainingCandidates = candidates.filter((candidate) =>
      !used.has(candidate) && artifactInfo(candidate, kind)?.chapterSlug === chapterSlug,
    );
    const target = remainingTargets[0];
    const candidate = remainingCandidates[0];
    if (target && candidate && remainingTargets.length === 1 && remainingCandidates.length === 1) {
      resolved.set(target.path, candidate);
      used.add(candidate);
    }
  }

  return resolved;
}
