import { type AssistantMessage } from "@/assistant/store";
import { type BookEntry } from "@/types/settings";
import { branchNotOnDeviceMessage, githubNeededMessage } from "@/assistant/tools/runtimeContract";
import { buildPullRequestProposal, pullRequestRevision, summarizePullRequestFiles } from "@/assistant/pullRequestProposal";
import { compareBranches, createPullRequest, getDefaultBranch, listBranchCommits, listBranches, listOpenPullRequests } from "@/github/githubClient";
import { githubRemoteAvailability } from "@/github/remoteAvailability";
import { localBranchCopy } from "@/assistant/branchRevision";
import { parseBranchName, parseBranchOperation } from "@/github/branchNameParser";
import { detectLiveVoiceCommand, liveVoiceCommand } from "@/assistant/liveStrofe";
import { resolveNavigateAction, resolveReadAloudAction } from "@/assistant/planner";
import { type PromptInput } from "./promptInput";
import { actionProvenance } from "./immediate";
import { makeAssistantMessage } from "./messages";
import { unresolvedTargetMessage } from "./targets";

export async function switchBookBranchFromPrompt(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const parsed = parseBranchName(input.prompt);
  if (parsed.status === "missing") return makeAssistantMessage("assistant", "Tell me the branch name, for example: switch to branch feature/new-ending or create branch fix/chapter-7.");
  if (parsed.status === "ambiguous") return makeAssistantMessage("assistant", `I found multiple branch names (${parsed.candidates.map((name) => `\`${name}\``).join(", ")}). Which one should I use?`);
  if (parsed.status === "invalid") return makeAssistantMessage("assistant", `\`${parsed.branchName}\` is not a valid Git branch name. Provide another name.`);
  const branchName = parsed.branchName;
  const createIfMissing = parseBranchOperation(input.prompt) === "create";
  const baseBranch = input.context.structure?.defaultBranch ?? "main";
  // Without GitHub a branch is switched to only when its working copy is on this device; making one is GitHub's.
  const remote = githubRemoteAvailability(input.book, input.token);
  if (remote !== "ready") {
    if (createIfMissing) return makeAssistantMessage("assistant", githubNeededMessage(remote, input.settings.ui.language));
    if (!await localBranchCopy(input.book, branchName)) return makeAssistantMessage("assistant", branchNotOnDeviceMessage(branchName, remote, input.settings.ui.language));
  }
  const provenance = await actionProvenance(input, "switch-branch", [], createIfMissing ? baseBranch : input.branch);
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    text: createIfMissing
      ? "I can create branch `" + branchName + "` from `" + baseBranch + "` and switch this book to it."
      : "I can switch this book to branch `" + branchName + "`." ,
    action: {
      ...provenance,
      kind: "switch-book-branch",
      bookId: input.book.id,
      branchName,
      createIfMissing,
      baseBranch,
    },
  };
}

export async function openReaderNavigation(input: PromptInput & { book: BookEntry }): Promise<AssistantMessage> {
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    text: "Opening the reader.",
    action: { kind: "navigate", to: `/app/books/${input.book.id}/reader`, label: "Reader" },
  };
}

export async function navigateFromPrompt(input: PromptInput & { book: BookEntry | null }): Promise<AssistantMessage> {
  const action = resolveNavigateAction(input.prompt, input.context, input.book?.id ?? null);
  if (!action) {
    return makeAssistantMessage("assistant", "Tell me where to go, for example: open the reader, go to chapter 3, or open research.");
  }
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    text: `Opening ${action.label ?? action.to}.`,
    action,
  };
}

export async function readCurrentPageFromPrompt(input: PromptInput & { book: BookEntry }): Promise<AssistantMessage> {
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  // The model that chose the tool says which chapter or paragraph; the words of the request are read as ever when it does not.
  const action = resolveReadAloudAction(input.toolArgs?.paragraph || input.toolArgs?.chapter ? [input.toolArgs.chapter, input.toolArgs.paragraph].filter(Boolean).join(" ") : input.prompt, input.context, input.book.id, { chosen: input.toolArgs !== undefined });
  if (!action) {
    return makeAssistantMessage("assistant", "I couldn't find a chapter or paragraph to read here. Open one, or say for example: read chapter 3.");
  }
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    text: `Reading ${action.title} aloud.`,
    action,
  };
}

export async function listBranchesMessage(input: PromptInput & { book: BookEntry; token: string }): Promise<AssistantMessage> {
  const branches = await listBranches(input.token, input.book.owner, input.book.repo);
  if (!branches.length) return makeAssistantMessage("assistant", "No branches found in this repository.");
  const current = input.context.structure?.loadedBranch;
  const lines = branches.map((entry) => `- ${entry.name === current ? "**" + entry.name + "** (current)" : entry.name}${entry.protected ? " · protected" : ""}`);
  return makeAssistantMessage("assistant", `Branches in ${input.book.owner}/${input.book.repo}:\n${lines.join("\n")}`);
}

export async function showBranchDiffMessage(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const base = input.context.structure?.defaultBranch ?? "main";
  const head = input.branch;
  if (base === head) return makeAssistantMessage("assistant", `You are on the default branch \`${base}\`, so there is nothing to compare.`);
  const files = await compareBranches(input.token, input.book.owner, input.book.repo, base, head);
  if (!files.length) return makeAssistantMessage("assistant", `No differences between \`${head}\` and \`${base}\`.`);
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  const lines = files.slice(0, 20).map((file) => `- ${file.status}: ${file.filename} (+${file.additions}/-${file.deletions})`);
  const more = files.length > 20 ? `\n…and ${files.length - 20} more files.` : "";
  return makeAssistantMessage("assistant", `\`${head}\` vs \`${base}\`: ${files.length} file(s), +${additions}/-${deletions}.\n${lines.join("\n")}${more}`);
}

export async function listCommitsMessage(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const commits = await listBranchCommits(input.token, input.book.owner, input.book.repo, input.branch);
  if (!commits.length) return makeAssistantMessage("assistant", `No commits found on \`${input.branch}\`.`);
  const lines = commits.slice(0, 15).map((commit) => `- \`${commit.sha.slice(0, 7)}\` ${commit.message} — ${commit.authorName}`);
  return makeAssistantMessage("assistant", `Recent commits on \`${input.branch}\`:\n${lines.join("\n")}`);
}

export async function listPullRequestsMessage(input: PromptInput & { book: BookEntry; token: string }): Promise<AssistantMessage> {
  const pulls = await listOpenPullRequests(input.token, input.book.owner, input.book.repo);
  if (!pulls.length) return makeAssistantMessage("assistant", "There are no open pull requests in this repository.");
  const lines = pulls.map((pull) => `- #${pull.number} ${pull.title} (${pull.head} → ${pull.base})\n  ${pull.htmlUrl}`);
  return makeAssistantMessage("assistant", `Open pull requests:\n${lines.join("\n")}`);
}

export async function createPullRequestFromPrompt(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const base = input.context.structure?.defaultBranch ?? "main";
  const head = input.branch;
  if (base === head) return makeAssistantMessage("assistant", `You are on the default branch \`${base}\`. Switch to a feature branch first, then I can open a pull request.`);
  const title = extractPullRequestTitle(input.prompt) ?? `Merge ${head} into ${base}`;
  const body = extractPullRequestBody(input.prompt) ?? "";
  const inspected = await buildPullRequestProposal({ token: input.token, owner: input.book.owner, repo: input.book.repo, base, head }, { getDefaultBranch, listBranches, listBranchCommits, compareBranches, listOpenPullRequests, createPullRequest });
  const changedFiles = summarizePullRequestFiles(inspected.files);
  const additions = changedFiles.reduce((sum, file) => sum + file.additions, 0);
  const deletions = changedFiles.reduce((sum, file) => sum + file.deletions, 0);
  const existingState = inspected.existing.length ? inspected.existing.map((pull) => `- #${pull.number} ${pull.title} (${pull.state}) ${pull.htmlUrl}`).join("\n") : "None";
  const files = changedFiles.length ? changedFiles.slice(0, 20).map((file) => `- ${file.status}: ${file.filename} (+${file.additions}/-${file.deletions})`).join("\n") : "None";
  const provenance = await actionProvenance(input, "create-pull-request", [], head);
  return {
    id: crypto.randomUUID(), role: "assistant",
    text: `Review this pull request proposal. Nothing will be created until you confirm.\n\n- Repository: \`${input.book.owner}/${input.book.repo}\`\n- Base: \`${base}\`\n- Head: \`${head}\`\n- Title: ${title}\n- Body: ${body || "(empty)"}\n- Changes: ${changedFiles.length} file(s), +${additions}/-${deletions}\n${files}\n- Existing pull request: ${existingState}`,
    action: { ...provenance, sourceRevision: pullRequestRevision(inspected.baseRevision, inspected.headRevision), kind: "confirm-create-pull-request", bookId: input.book.id, base, head, title, body, baseRevision: inspected.baseRevision, headRevision: inspected.headRevision, changedFiles, existingPullRequests: inspected.existing.map(({ number, title: pullTitle, htmlUrl, state }) => ({ number, title: pullTitle, htmlUrl, state })) },
  };
}

function extractPullRequestTitle(prompt: string): string | null {
  const match = prompt.match(/(?:titled?|title|dal titolo|con titolo|chiamala|call it)\s+["“']?([^"”'\n]+)["”']?/i);
  const title = match?.[1]?.trim();
  return title && title.length > 1 ? title : null;
}

function extractPullRequestBody(prompt: string): string | null {
  const match = prompt.match(/(?:body|description|corpo|descrizione)\s+["“']([^"”'\n]+)["”']/i);
  return match?.[1]?.trim() || null;
}

/**
 * `repeat-strofe` and `rewrite-strofe`: the live reading is the panel's (what it said, which stanza), so the tool only says what to do with it: the message carries the
 * command and the panel runs it once the answer is in. A model without tool calls reaches them by the keyword rules, which read the same words.
 */
export async function liveVoiceCommandMessage(toolId: "repeat-strofe" | "rewrite-strofe", input: PromptInput): Promise<AssistantMessage> {
  const state = input.liveReading ?? { strofe: 0, pendingRewrite: false };
  if (!state.strofe && !state.pendingRewrite) return makeAssistantMessage("assistant", "Nothing was read aloud just now, so there is nothing to repeat or rewrite: ask me to read something first.");
  const detected = detectLiveVoiceCommand(input.prompt, state);
  const command = input.toolArgs?.live ? liveVoiceCommand(toolId, input.toolArgs.live) : detected?.command ?? (toolId === "repeat-strofe" ? { op: "repeat" as const, window: { kind: "last" as const, count: 1 } } : state.pendingRewrite ? { op: "answer" as const } : { op: "rewrite" as const, window: { kind: "last" as const, count: 1 } });
  const text = command.op === "repeat" ? "Reading it again." : command.op === "answer" ? "Got it." : "Rewriting it.";
  // `spoken` empty on purpose: the panel reads the stanzas or the proposal itself, so the turn must not say its placeholder first.
  return { ...makeAssistantMessage("assistant", text), spoken: "", action: { kind: "live-voice", ...command } };
}
