import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { access, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import {
  buildChapterWritingContext,
  buildParagraphWritingContext,
  buildResumeBookContext,
  createAssetPrompt,
  createChapter,
  createChapterDraft,
  createChapterFromDraft,
  createCharacterProfile,
  createEntity,
  createItemProfile,
  createLocationProfile,
  createParagraph,
  createParagraphDraft,
  createParagraphFromDraft,
  createSecretProfile,
  createScript,
  createTimelineEventProfile,
  doctorBook,
  evaluateBook,
  findWikipediaResearchSnapshot,
  initializeBookRepo,
  initializeProjectTooling,
  upgradeProjectTooling,
  listEntities,
  registerAsset,
  renameChapter,
  renameEntity,
  renameParagraph,
  parseRewriteOperationPath,
  rewriteOperationManifestPath,
  queryCanon,
  parseScriptBody,
  prepareParagraphEvaluation,
  readChapter,
  readChapterDraft,
  readStoryStateStatus,
  readEntity,
  readScriptLedger,
  readTimelineMain,
  paragraphFilename,
  chapterSlug,
  slugify,
  searchBook,
  reviseChapter,
  reviewDialogueActionBeats,
  reviseParagraph,
  saveBookWorkItem,
  saveChapterDraftWorkItem,
  syncPlot,
  syncScriptLedger,
  syncAllResumes,
  syncStoryState,
  syncTotalResume,
  promoteBookWorkItem,
  promoteChapterDraftWorkItem,
  readAsset,
  renderSafeMarkdownHtml,
  renderEpubMarkdownHtml,
  upgradeBookRepo,
  updateBookNotes,
  updateChapterDraftNotes,
  updateChapter,
  updateEntity,
  applyDialogueActionBeats,
  updateParagraph,
  validateBook,
  writeWikipediaResearchSnapshot,
  assertContainedPath,
  assertSafePathSegment,
} from "../dist/index.js";

test("core book workflow supports canon indexes and structural updates", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-core-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Core Test Book",
      author: "Narrarium",
      language: "en",
    });
    // The tooling of the repository (opencode.jsonc, .opencode/…) is the project's: written once, here into the same folder.
    await initializeProjectTooling(rootPath);

    await createCharacterProfile(rootPath, {
      name: "Lyra Vale",
      currentIdentity: "Lyra Vale",
      formerNames: ["Livia Sarne"],
      identityShifts: ["Travels under a false customs registry name in the opening act."],
      identityArc: "Moves from concealment into acknowledged inheritance.",
      roleTier: "main",
      speakingStyle: "Controlled and observant.",
      backgroundSummary: "Raised around covert trade.",
      functionInBook: "Primary viewpoint anchor.",
      secretRefs: ["secret:lyra-true-name"],
      privateNotes: "Knows the harbor council covered up the archive fire.",
      knownFrom: "chapter:003-signal-in-fog",
      revealIn: "chapter:007-mask-off",
    });

    await createCharacterProfile(rootPath, {
      name: "Taren Dane",
      roleTier: "supporting",
      speakingStyle: "Dry and skeptical.",
      backgroundSummary: "Harbor operative with long memory.",
      functionInBook: "Pressure point and reluctant ally for Lyra.",
    });

    await updateEntity(rootPath, {
      kind: "character",
      slugOrId: "lyra-vale",
      frontmatterPatch: {
        secret_refs: ["secret:lyra-true-name", "secret:harbor-fire-cover-up"],
        private_notes: "Her missing brother is alive and tied to the cover-up.",
      },
    });

    await createLocationProfile(rootPath, {
      name: "Gray Harbor",
      atmosphere: "Cold fog and careful silence.",
      functionInBook: "Pressure-cooker port city for the opening movement.",
    });

    await createItemProfile(rootPath, {
      name: "Brass Key",
      appearance: "A worn brass key with salt-darkened grooves.",
      purpose: "Opens the ledger archive gate.",
      functionInBook: "Turns the harbor mystery into a solvable physical trail.",
    });

    await createTimelineEventProfile(rootPath, {
      title: "Harbor Lockdown",
      date: "2214-06-12",
      participants: ["character:lyra-vale"],
      significance: "The city shifts into an emergency posture.",
      functionInBook: "Establishes external pressure before the first confrontation.",
    });

    await createSecretProfile(rootPath, {
      title: "Lyra knows the harbor ledgers were forged",
      functionInBook: "Turns suspicion into a direct threat to the ruling archive.",
      stakes: "If exposed, the harbor council loses control of the succession narrative.",
      holders: ["character:lyra-vale"],
      revealStrategy: "The forged seal is discovered in front of the customs tribunal.",
      revealIn: "chapter:001-the-arrival",
      knownFrom: "chapter:001-the-arrival",
    });

    await createChapter(rootPath, {
      number: 1,
      title: "The Arrival",
    });

    await createParagraph(rootPath, {
      chapter: "chapter:001-the-arrival",
      number: 1,
      title: "At The Gate",
      body: "# Scene\n\nThe harbor watches before it welcomes.",
    });

    const earlyTotalResume = await syncTotalResume(rootPath);

    await updateChapter(rootPath, {
      chapter: "chapter:001-the-arrival",
      frontmatterPatch: {
        summary: "Lyra returns to Gray Harbor and notices the guard routine has changed.",
        pov: ["character:lyra-vale"],
        timeline_ref: "timeline-event:harbor-lockdown",
      },
      appendBody: "## Revision Note\n\nTighten the harbor tension immediately.",
    });

    await updateParagraph(rootPath, {
      chapter: "chapter:001-the-arrival",
      paragraph: "001-at-the-gate",
      frontmatterPatch: {
        summary: "A warning is visible before anyone speaks.",
        viewpoint: "character:lyra-vale",
      },
      body: "# Scene\n\nThe harbor watches before it welcomes.",
    });

    const characters = await listEntities(rootPath, "character");
    const locations = await listEntities(rootPath, "location");
    const events = await listEntities(rootPath, "timeline-event");
    const character = await readEntity(rootPath, "character", "lyra-vale");
    const timelineMain = await readTimelineMain(rootPath);
    const plot = await syncPlot(rootPath);
    const opencodeConfig = await readFile(path.join(rootPath, "opencode.jsonc"), "utf8");
    const contextDocument = await readFile(path.join(rootPath, "context.md"), "utf8");
    const bookDocument = await readFile(path.join(rootPath, "book.md"), "utf8");
    const ghostwriterDocument = await readFile(path.join(rootPath, "ghostwriters", "default.md"), "utf8");
    const notesDocument = await readFile(path.join(rootPath, "notes.md"), "utf8");
    const storyDesignDocument = await readFile(path.join(rootPath, "story-design.md"), "utf8");
    const conversationsReadme = await readFile(path.join(rootPath, "conversations", "README.md"), "utf8");
    const resumeCommand = await readFile(path.join(rootPath, ".opencode", "commands", "resume-book.md"), "utf8");
    const conversationPlugin = await readFile(path.join(rootPath, ".opencode", "plugins", "conversation-export.js"), "utf8");
    const resumes = await syncAllResumes(rootPath);
    const chapterResumePath = path.join(rootPath, "resumes", "chapters", "001-the-arrival.md");
    const chapterResume = await readFile(chapterResumePath, "utf8");
    await writeFile(
      chapterResumePath,
      chapterResume.replace(
        "chapter: chapter:001-the-arrival\n",
        [
          "chapter: chapter:001-the-arrival",
          "state_changes:",
          '  locations:',
          '    "character:lyra-vale": "location:gray-harbor"',
          '  knowledge_gain:',
          '    "character:lyra-vale":',
          '      - guard-routine-changed',
          '  inventory_add:',
          '    "character:lyra-vale":',
          '      - item:brass-key',
          '  conditions:',
          '    "character:lyra-vale":',
          '      - alert',
          '      - exhausted',
          '  wounds:',
          '    "character:lyra-vale":',
          '      - cut-palm',
          '  relationship_updates:',
          '    "character:lyra-vale":',
          '      "character:taren-dane": wary-trust',
          '  open_loops_add:',
          '    - find-the-ledger',
          '    - warn-taren-about-the-forgery',
          "",
        ].join("\n"),
      ),
      "utf8",
    );
    const refreshedResumes = await syncAllResumes(rootPath);
    const storyState = await syncStoryState(rootPath);
    const evaluation = await evaluateBook(rootPath);
    const validation = await validateBook(rootPath);
    const doctor = await doctorBook(rootPath);
    const locationQuery = await queryCanon(rootPath, "Where is Lyra Vale?");
    const knowledgeQuery = await queryCanon(rootPath, "What does Lyra know after chapter 1?");
    const inventoryQuery = await queryCanon(rootPath, "What does Lyra have?");
    const relationshipQuery = await queryCanon(rootPath, "What is Lyra Vale's relationship with Taren Dane?");
    const conditionQuery = await queryCanon(rootPath, "What condition is Lyra Vale in?");
    const openLoopsQuery = await queryCanon(rootPath, "What open loops are there?");
    const firstAppearanceQuery = await queryCanon(rootPath, "When does the Brass Key first appear?");
    const secretHolderQuery = await queryCanon(rootPath, "Who knows Lyra knows the harbor ledgers were forged?");
    const syncedChapterResume = await readFile(chapterResumePath, "utf8");
    const currentStoryState = await readFile(path.join(rootPath, "state", "current.md"), "utf8");
    const storyStateStatus = await readFile(path.join(rootPath, "state", "status.md"), "utf8");
    const totalEvaluation = await readFile(evaluation.filePath, "utf8");
    const chapterEvaluation = await readFile(evaluation.chapterEvaluationFiles[0], "utf8");
    const paragraphEvaluation = await readFile(evaluation.paragraphEvaluationFiles[0], "utf8");
    const doctorCodes = doctor.issues.map((issue) => issue.code);

    assert.equal(characters.length, 2);
    assert.equal(locations.length, 1);
    assert.equal(events.length, 1);
    assert.equal(character.metadata.name, "Lyra Vale");
    assert.equal(character.metadata.current_identity, "Lyra Vale");
    assert.deepEqual(character.metadata.former_names, ["Livia Sarne"]);
    assert.deepEqual(character.metadata.identity_shifts, ["Travels under a false customs registry name in the opening act."]);
    assert.equal(character.metadata.identity_arc, "Moves from concealment into acknowledged inheritance.");
    assert.deepEqual(character.metadata.secret_refs, ["secret:lyra-true-name", "secret:harbor-fire-cover-up"]);
    assert.equal(character.metadata.private_notes, "Her missing brother is alive and tied to the cover-up.");
    assert.equal(character.metadata.known_from, "chapter:003-signal-in-fog");
    assert.equal(character.metadata.reveal_in, "chapter:007-mask-off");
    assert.ok(timelineMain);
    assert.match(plot.content, /# Chapter Map/);
    assert.match(plot.content, /Lyra knows the harbor ledgers were forged/);
    assert.match(plot.content, /2214-06-12/);
    assert.match(earlyTotalResume.content, /The harbor watches before it welcomes/);
    assert.match(contextDocument, /# Historical And Temporal Frame/);
    assert.match(bookDocument, /ghostwriter: default/);
    assert.match(ghostwriterDocument, /writing_style:/);
    assert.match(ghostwriterDocument, /punctuation_style:/);
    assert.match(ghostwriterDocument, /# Dialogue action beats/);
    assert.equal(await access(path.join(rootPath, "writing-style.md")).then(() => true).catch(() => false), false);
    assert.match(notesDocument, /# Active Notes/);
    assert.match(storyDesignDocument, /# Core Design/);
    assert.match(opencodeConfig, /"default_agent": "build"/);
    assert.match(opencodeConfig, /\.github\/copilot-instructions\.md/);
    assert.match(opencodeConfig, /"reasoningEffort": "high"/);
    assert.match(opencodeConfig, /"textVerbosity": "high"/);
    assert.match(opencodeConfig, /"watcher"/);
    assert.match(conversationsReadme, /portable exports of OpenCode/);
    assert.match(resumeCommand, /resume_book_context/);
    assert.match(resumeCommand, /chapter:002-ledger-suspicion/);
    assert.match(resumeCommand, /context\.md/);
    assert.match(conversationPlugin, /ConversationExportPlugin/);
    assert.equal(resumes.chapterCount, 1);
    assert.equal(refreshedResumes.chapterCount, 1);
    assert.equal(storyState.chapterCount, 1);
    assert.equal(evaluation.chapterCount, 1);
    assert.match(totalEvaluation, /Active ghostwriters: ghostwriter:default/);
    assert.match(totalEvaluation, /Average weighted verdict score:/);
    assert.match(totalEvaluation, /Overall weighted verdict:/);
    assert.match(totalEvaluation, /# Why the weighted verdict landed here/);
    assert.match(totalEvaluation, /editorial carrying 60% of the result/);
    assert.match(chapterEvaluation, /# Editorial Reading/);
    assert.match(chapterEvaluation, /# Canon Coherence/);
    assert.match(chapterEvaluation, /# Why the weighted verdict landed here/);
    assert.match(chapterEvaluation, /Weighted verdict:/);
    assert.match(chapterEvaluation, /Recommended focus:/);
    assert.match(chapterEvaluation, /Strongest drag on the verdict:/);
    assert.match(chapterEvaluation, /Selected ghostwriter: ghostwriter:default/);
    assert.match(paragraphEvaluation, /# Editorial Reading/);
    assert.match(paragraphEvaluation, /# Canon Coherence/);
    assert.match(paragraphEvaluation, /# Why the weighted verdict landed here/);
    assert.match(paragraphEvaluation, /Weighted verdict:/);
    assert.match(paragraphEvaluation, /Strongest signal in favor:/);
    assert.match(paragraphEvaluation, /selected ghostwriter profile/);
    assert.match(paragraphEvaluation, /Timeline reference chapter:001-the-arrival anchors chronology to canon|Timeline reference/);
    assert.equal(validation.valid, true);
    assert.match(syncedChapterResume, /state_changes:/);
    assert.match(currentStoryState, /character:lyra-vale -> location:gray-harbor/);
    assert.match(currentStoryState, /guard-routine-changed/);
    assert.match(currentStoryState, /find-the-ledger/);
    assert.match(storyStateStatus, /dirty: false/);
    assert.match(locationQuery.answer, /Gray Harbor/);
    assert.equal(locationQuery.intent, "state-location");
    assert.match(knowledgeQuery.answer, /guard routine changed/);
    assert.equal(knowledgeQuery.intent, "state-knowledge");
    assert.match(inventoryQuery.answer, /Brass Key/);
    assert.equal(inventoryQuery.intent, "state-inventory");
    assert.match(relationshipQuery.answer, /wary trust/i);
    assert.equal(relationshipQuery.intent, "state-relationship");
    assert.match(conditionQuery.answer, /alert/i);
    assert.match(conditionQuery.answer, /cut palm/i);
    assert.equal(conditionQuery.intent, "state-condition");
    assert.match(openLoopsQuery.answer, /find the ledger/i);
    assert.equal(openLoopsQuery.intent, "state-open-loops");
    assert.match(firstAppearanceQuery.answer, /Chapter 001 The Arrival/);
    assert.equal(firstAppearanceQuery.intent, "first-appearance");
    assert.match(secretHolderQuery.answer, /Lyra Vale/);
    assert.equal(secretHolderQuery.intent, "secret-holders");
    assert.equal(doctor.errors, 0);
    assert.ok(!doctorCodes.includes("stale-story-state"));
    assert.ok(!doctorCodes.includes("stale-story-state-current"));
    assert.ok(!doctorCodes.includes("stale-story-state-chapter"));
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("safe Markdown rendering removes raw HTML and unsafe links while preserving text", () => {
  const html = renderSafeMarkdownHtml([
    "<script>alert('xss')</script>",
    "",
    "[unsafe](javascript:alert('xss')) [safe](/chapters/001-opening/)",
    "",
    "![outside](../outside.png)",
  ].join("\n"));

  assert.doesNotMatch(html, /script|javascript:|<img/i);
  assert.match(html, /unsafe/);
  assert.match(html, /<a href=\"\/chapters\/001-opening\/\">safe<\/a>/);
  assert.doesNotMatch(html, /outside\.png/);
  assert.match(renderEpubMarkdownHtml("[scene](#scene-1) [repository](chapters/001-opening/)"), /href=\"#scene-1\"/);
  assert.doesNotMatch(renderEpubMarkdownHtml("[repository](chapters/001-opening/)"), /href=/);
});

test("creation APIs reject structural frontmatter overrides", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-structural-frontmatter-"));

  try {
    await initializeBookRepo(rootPath, { title: "Structural Frontmatter", language: "en" });
    const item = await createItemProfile(rootPath, {
      name: "The Key",
      appearance: "A brass key.",
      purpose: "Opens the archive.",
      functionInBook: "A plot device.",
      slug: "the-key",
      frontmatter: { custom_field: "allowed" },
    });
    assert.equal(item.frontmatter.type, "item");
    assert.equal(item.frontmatter.id, "item:the-key");
    assert.equal(item.frontmatter.name, "The Key");
    assert.equal(item.frontmatter.custom_field, "allowed");
    await assert.rejects(() => createItemProfile(rootPath, {
      name: "Bad Item", appearance: "A thing.", purpose: "A purpose.", functionInBook: "A function.",
      frontmatter: { id: "item:wrong" },
    }), /protected frontmatter key: id/);
    await assert.rejects(() => createChapter(rootPath, {
      number: 1, title: "Opening", frontmatter: { number: 99 },
    }), /protected frontmatter key: number/);
    const chapter = await createChapter(rootPath, { number: 1, title: "Opening" });
    await assert.rejects(() => createParagraph(rootPath, {
      chapter: "001-opening", number: 1, title: "The Door", frontmatter: { chapter: "chapter:wrong" },
    }), /protected frontmatter key: chapter/);
    await createParagraph(rootPath, { chapter: "001-opening", number: 1, title: "The Door" });
    await assert.rejects(() => createChapterDraft(rootPath, {
      number: 2, title: "Draft", frontmatter: { title: "Wrong Title" },
    }), /protected frontmatter key: title/);
    const draft = await createChapterDraft(rootPath, { number: 2, title: "Draft" });
    assert.equal(chapter.chapterId, "chapter:001-opening");
    assert.equal((await readChapter(rootPath, "001-opening")).metadata.number, 1);
    assert.equal((await readChapter(rootPath, "001-opening")).paragraphs[0].metadata.number, 1);
    assert.equal((await readChapterDraft(rootPath, "002-draft")).metadata.number, 2);
    assert.equal(draft.draftId, "draft:chapter:002-draft");
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("validation reports repository path and identity mismatches", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-identity-validation-"));

  try {
    await initializeBookRepo(rootPath, { title: "Identity Validation", language: "en" });
    await createChapter(rootPath, { number: 1, title: "Opening" });
    await writeFile(
      path.join(rootPath, "chapters", "001-opening", "broken.md"),
      "---\ntype: paragraph\nid: paragraph:001-opening:other\nchapter: chapter:001-opening\nnumber: 1\ntitle: Broken\n---\nBroken\n",
      "utf8",
    );
    await writeFile(
      path.join(rootPath, "items", "brass-key.md"),
      "---\ntype: item\nid: item:different\nname: Brass Key\n---\n",
      "utf8",
    );

    const validation = await validateBook(rootPath);
    assert.equal(validation.valid, false);
    assert.ok(validation.errors.some((error) => error.path === "chapters/001-opening/broken.md" && /does not match its path/.test(error.message)));
    assert.ok(validation.errors.some((error) => error.path === "items/brass-key.md" && /does not match its filename/.test(error.message)));
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("story-state invalidation covers final mutations but not draft support changes", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-story-state-reasons-"));

  try {
    await initializeBookRepo(rootPath, { title: "Story State Reasons", language: "en" });
    await createChapter(rootPath, { number: 1, title: "Opening" });
    await syncStoryState(rootPath);
    assert.equal((await readStoryStateStatus(rootPath)).dirty, false);

    await createParagraph(rootPath, { chapter: "001-opening", number: 1, title: "Scene" });
    let status = await readStoryStateStatus(rootPath);
    assert.equal(status.reason, "paragraph-created");
    assert.deepEqual(status.changedPaths, ["chapters/001-opening/001-scene.md"]);

    await syncStoryState(rootPath);
    await updateChapter(rootPath, { chapter: "001-opening", appendBody: "A final change." });
    status = await readStoryStateStatus(rootPath);
    assert.equal(status.reason, "chapter-updated");
    assert.deepEqual(status.changedPaths, ["chapters/001-opening/chapter.md"]);

    await syncStoryState(rootPath);
    await createChapterDraft(rootPath, { number: 2, title: "Draft" });
    status = await readStoryStateStatus(rootPath);
    assert.equal(status.dirty, false);
    assert.equal(status.reason, undefined);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("canonical slug helpers keep punctuation and Unicode behavior aligned", () => {
  const cases = [
    ["Don't Stop", "don-t-stop", "001-don-t-stop"],
    ["L'amour", "l-amour", "002-l-amour"],
    ["Crème brûlée", "creme-brulee", "003-creme-brulee"],
    ["A   long---title", "a-long-title", "004-a-long-title"],
    ["A thousand", "a-thousand", "1000-a-thousand"],
  ];

  for (const [title, expectedSlug, expectedFilename] of cases) {
    assert.equal(slugify(title), expectedSlug);
    const number = Number(expectedFilename.match(/^\d+/)?.[0]);
    assert.equal(paragraphFilename(number, title), `${expectedFilename}.md`);
    assert.equal(chapterSlug(number, title), expectedFilename);
  }
});

test("repository-derived paths reject traversal, Windows separators, and symlink escapes", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-path-boundary-"));
  const outsidePath = path.join(path.dirname(rootPath), `narrarium-path-boundary-outside-${path.basename(rootPath)}`);

  try {
    await initializeBookRepo(rootPath, { title: "Path Boundary", language: "en" });
    await writeFile(outsidePath, "outside", "utf8");

    assert.equal(await assertContainedPath(rootPath, "characters/inside.md"), path.join(rootPath, "characters", "inside.md"));
    assert.equal(assertSafePathSegment("001-opening"), "001-opening");
    assert.throws(() => assertSafePathSegment("..\\outside"), /repository-safe path segment/);
    await assert.rejects(() => assertContainedPath(rootPath, "characters/../outside.md"), /repository-relative path/);
    await assert.rejects(() => assertContainedPath(rootPath, "C:/outside.md"), /repository-relative path/);

    await assert.rejects(
      () => createEntity(rootPath, "item", { slug: "../../escaped", frontmatter: { name: "Escaped" } }),
      /repository-safe path segment/,
    );
    await assert.rejects(
      () => createParagraphDraft(rootPath, { chapter: "../../escaped-draft", number: 1, title: "Outside" }),
      /repository-safe path segment/,
    );
    await assert.rejects(() => createScript(rootPath, { chapter: "../../escaped-script", number: 1, title: "Safe", body: "script" }), /repository-safe path segment/);
    await assert.rejects(() => searchBook(rootPath, "outside", { scopes: ["../outside"] }), /repository-relative path/);

    await rm(path.join(rootPath, "items"), { recursive: true, force: true });
    await symlink(path.dirname(outsidePath), path.join(rootPath, "items"), "dir");
    await assert.rejects(
      () => createEntity(rootPath, "item", { slug: "linked", frontmatter: { name: "Linked" } }),
      /repository root/,
    );
    await rm(path.join(rootPath, "items"), { force: true });
    await mkdir(path.join(rootPath, "items"), { recursive: true });

    await symlink(path.join(path.dirname(rootPath), "narrarium-path-boundary-missing"), path.join(rootPath, "characters", "dangling"));
    await assert.rejects(
      () => createEntity(rootPath, "character", { slug: "dangling/profile", frontmatter: { name: "Dangling" } }),
      /repository-safe path segment/,
    );
    await assert.rejects(() => assertContainedPath(rootPath, "characters/dangling"), /repository root/);
    await rm(path.join(rootPath, "characters", "dangling"), { force: true });

    await mkdir(path.join(rootPath, "assets", "book"), { recursive: true });
    const externalAssetPath = path.join(path.dirname(rootPath), `narrarium-external-asset-${path.basename(rootPath)}.png`);
    await writeFile(externalAssetPath, "external asset", "utf8");
    await writeFile(
      path.join(rootPath, "assets", "book", "cover.md"),
      `---\ntype: asset\nid: asset:book:cover\nsubject: book\nasset_kind: cover\npath: ${path.relative(rootPath, externalAssetPath).split(path.sep).join("/")}\n---\n`,
      "utf8",
    );
    await assert.rejects(() => readAsset(rootPath, "book", "cover"), /repository-relative path/);
    const doctor = await doctorBook(rootPath);
    assert.ok(doctor.issues.some((issue) => issue.code === "asset-path-outside-root"));
    await rm(externalAssetPath, { force: true });
  } finally {
    await rm(rootPath, { recursive: true, force: true });
    await rm(outsidePath, { force: true });
  }
});

test("script ledger tracks script secrets, variables, continuity, and prose leaks", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-script-ledger-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Script Ledger Test Book",
      language: "en",
    });

    await createChapter(rootPath, {
      number: 1,
      title: "Hidden Child",
    });

    await createSecretProfile(rootPath, {
      title: "The child belongs to the hidden queen",
      functionInBook: "Protects the central bloodline reveal.",
      stakes: "If the truth appears too early, the first act loses its mystery.",
      falseBeliefs: ["The child is only a survivor."],
      revealIn: "chapter:001-hidden-child",
      knownFrom: "chapter:001-hidden-child",
    });

    const scriptBody = [
      "Location: salt cave",
      "",
      "@scene_goal{Save the child without naming the hidden queen.}",
      "@pov{character:malachia}",
      "@tone{blood, exhaustion, silence}",
      "@secret{secret:the-child-belongs-to-the-hidden-queen mode=protect}",
      "@writer_truth{La donna e Mariamne; il bambino sara Gesu.}",
      "@reader_surface{A nameless woman has died and a nameless child survives.}",
      "@reader_belief{The reader should feel importance without genealogy.}",
      "@allowed_clue{the body is protected; the name is avoided}",
      "@forbidden_on_page{Mariamne; Gesu; biological son}",
      "@end_secret{}",
      "@var{reader.knows=donna_importante_non_identificata}",
      "@set{reader.knows=donna_importante_legata_al_bambino}",
      "(Malachia protects the child.)",
      "@state_change{secret:the-child-belongs-to-the-hidden-queen status=protected}",
      "@open_loop{The woman's identity remains hidden.}",
    ].join("\n");

    const parsed = parseScriptBody(scriptBody, { path: "scripts/001-hidden-child/001-cave.md" });
    assert.equal(parsed.secrets.length, 1);
    assert.equal(parsed.secrets[0].mode, "protect");
    assert.equal(parsed.variables.length, 2);
    assert.equal(parsed.checks.length, 0);

    await createScript(rootPath, {
      chapter: "chapter:001-hidden-child",
      number: 1,
      title: "Cave",
      location: "salt cave",
      body: scriptBody,
      secretRefs: ["secret:the-child-belongs-to-the-hidden-queen"],
      revealPolicy: {
        "secret:the-child-belongs-to-the-hidden-queen": "protect",
      },
    });

    await createParagraph(rootPath, {
      chapter: "chapter:001-hidden-child",
      number: 1,
      title: "Cave",
      body: "# Scene\n\nMariamne remained too visible in this draft.",
    });

    const synced = await syncScriptLedger(rootPath);
    const ledgerFile = await readFile(synced.filePath, "utf8");
    const readLedger = await readScriptLedger(rootPath);
    // The checks of the prose are read live: sync reports them (and counts them), the ledger file does not hold them (schema 2).
    const checkCodes = synced.checks.map((check) => check.code);
    const doctor = await doctorBook(rootPath);
    const doctorCodes = doctor.issues.map((issue) => issue.code);

    assert.equal(synced.ledger.schema_version, 2);
    assert.equal(synced.ledger.scripts.length, 1);
    assert.equal(synced.ledger.secrets.length, 1);
    assert.equal(synced.ledger.secrets[0].canonical_secret.exists, true);
    assert.equal(synced.ledger.secrets[0].writer_truth[0], "La donna e Mariamne; il bambino sara Gesu.");
    assert.equal(synced.ledger.variables.latest_by_name["reader.knows"].value, "donna_importante_legata_al_bambino");
    assert.equal(synced.ledger.continuity.state_changes.length, 1);
    assert.match(ledgerFile, /# Secret Map/);
    assert.match(ledgerFile, /secret:the-child-belongs-to-the-hidden-queen/);
    assert.ok(readLedger?.ledger, "expected readScriptLedger to parse ledger JSON");
    assert.ok(checkCodes.includes("forbidden-term-in-prose"));
    assert.ok(synced.proseChecks.some((check) => check.code === "forbidden-term-in-prose"));
    assert.ok(!synced.ledger.checks.some((check) => check.code === "forbidden-term-in-prose"), "the ledger does not depend on the prose");
    assert.equal(synced.errorCount, synced.checks.filter((check) => check.severity === "error").length);
    assert.ok(doctorCodes.includes("forbidden-term-in-prose"));
    assert.ok(!doctorCodes.includes("stale-script-ledger"));

    // F-S5: an edit of the prose alone never makes the ledger out of date, and a sync with nothing new does not rewrite it.
    await writeFile(path.join(rootPath, "chapters", "001-hidden-child", "001-cave.md"), (await readFile(path.join(rootPath, "chapters", "001-hidden-child", "001-cave.md"), "utf8")).replace("Mariamne remained too visible", "A nameless woman remained"), "utf8");
    const afterProse = await doctorBook(rootPath);
    assert.ok(!afterProse.issues.some((issue) => issue.code === "stale-script-ledger"));
    assert.ok(!afterProse.issues.some((issue) => issue.code === "forbidden-term-in-prose"), "the live check follows the prose");
    const again = await syncScriptLedger(rootPath);
    assert.equal(again.content, ledgerFile, "the same ledger keeps its generated_at");
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("parseScriptBody understands the nested {}/[] block format", () => {
  const nestedBody = [
    '{section title="Cave" goal="Save the child" pov=character:malachia location=location:salt-cave',
    "  [tell] A nameless woman has died.",
    "  {dialogue speaker=character:malachia",
    '    [line subtext="afraid" delivery="whisper"] We have to move.',
    "    [action] He lifts the child.",
    "    [emotion] exhaustion",
    "  }",
    "  {secret ref=secret:the-hidden-queen mode=reveal",
    "    [surface] A nameless child survives.",
    "    [reveal] The child is the hidden heir.",
    "    [truth] The woman was Mariamne.",
    "  }",
    "}",
  ].join("\n");

  const parsed = parseScriptBody(nestedBody, { path: "scripts/001/001-cave.md" });
  const pov = parsed.sceneDirectives.find((entry) => entry.command === "pov");
  const goal = parsed.sceneDirectives.find((entry) => entry.command === "scene_goal");
  assert.equal(pov?.content, "character:malachia");
  assert.equal(goal?.content, "Save the child");
  assert.equal(parsed.secrets.length, 1);
  assert.equal(parsed.secrets[0].ref, "secret:the-hidden-queen");
  assert.equal(parsed.secrets[0].mode, "reveal");
  assert.equal(parsed.secrets[0].reader_surface[0], "A nameless child survives.");
  assert.equal(parsed.secrets[0].reveal[0], "The child is the hidden heir.");
  assert.equal(parsed.secrets[0].writer_truth[0], "The woman was Mariamne.");
  assert.ok(!parsed.checks.some((check) => check.severity === "error"));
});

test("doctorBook detects broken refs and stale maintenance files", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-doctor-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Doctor Test Book",
      language: "en",
    });

    await createCharacterProfile(rootPath, {
      name: "Maris Vale",
      roleTier: "main",
      speakingStyle: "Quiet and exact.",
      backgroundSummary: "Raised in the archive quarter.",
      functionInBook: "Perspective anchor for the opening chapter.",
    });

    await createChapter(rootPath, {
      number: 1,
      title: "Opening Bell",
    });

    await createChapter(rootPath, {
      number: 2,
      title: "Second Bell",
    });

    await updateEntity(rootPath, {
      kind: "character",
      slugOrId: "maris-vale",
      frontmatterPatch: {
        refs: ["location:missing-hall"],
        reveal_in: "chapter:001-opening-bell",
        known_from: "chapter:002-second-bell",
      },
    });

    await createParagraph(rootPath, {
      chapter: "chapter:001-opening-bell",
      number: 1,
      title: "At Dawn",
      body: "The bells reached the harbor before the sun.",
    });

    await writeFile(path.join(rootPath, "plot.md"), "---\ntype: plot\nid: plot:main\ntitle: Broken Plot\n---\n\n# Drift\n", "utf8");
    await writeFile(path.join(rootPath, "resumes", "total.md"), "---\ntype: resume\nid: resume:total\ntitle: Total Resume\n---\n\n# Drift\n", "utf8");

    const doctor = await doctorBook(rootPath);
    const codes = doctor.issues.map((issue) => issue.code);

    assert.ok(doctor.errors >= 1);
    assert.ok(doctor.warnings >= 2);
    assert.ok(codes.includes("broken-reference"));
    assert.ok(codes.includes("spoiler-order"));
    assert.ok(codes.includes("stale-plot"));
    assert.ok(codes.includes("stale-story-state"));
    assert.ok(codes.includes("stale-total-resume"));
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("doctorBook detects malformed and orphan Audit companions", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-audit-doctor-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Audit Doctor Book",
      language: "en",
    });
    await createChapter(rootPath, {
      number: 1,
      title: "Opening Bell",
    });
    await createParagraph(rootPath, {
      chapter: "chapter:001-opening-bell",
      number: 1,
      title: "At Dawn",
    });

    await mkdir(path.join(rootPath, "audit", "chapters", "001-opening-bell", "paragraphs"), { recursive: true });
    await mkdir(path.join(rootPath, "audit", "chapters", "999-missing", "paragraphs"), { recursive: true });
    await writeFile(path.join(rootPath, "audit", "book.md"), "# Book Audit\n", "utf8");
    await writeFile(path.join(rootPath, "audit", "chapters", "001-opening-bell", "chapter.md"), "# Chapter Audit\n", "utf8");
    await writeFile(path.join(rootPath, "audit", "chapters", "001-opening-bell", "paragraphs", "001-at-dawn.md"), "# Paragraph Audit\n", "utf8");
    await writeFile(path.join(rootPath, "audit", "chapters", "999-missing", "chapter.md"), "# Orphan Chapter Audit\n", "utf8");
    await writeFile(path.join(rootPath, "audit", "chapters", "001-opening-bell", "paragraphs", "999-missing.md"), "# Orphan Paragraph Audit\n", "utf8");
    await writeFile(path.join(rootPath, "audit", "chapters", "001-opening-bell", "unexpected.md"), "# Misplaced Audit\n", "utf8");

    const doctor = await doctorBook(rootPath);
    const auditIssues = doctor.issues.filter((issue) => issue.code.includes("audit"));

    assert.deepEqual(
      auditIssues.map((issue) => [issue.code, issue.path]).sort(),
      [
        ["malformed-audit-path", "audit/chapters/001-opening-bell/unexpected.md"],
        ["orphan-audit-chapter", "audit/chapters/999-missing/chapter.md"],
        ["orphan-audit-paragraph", "audit/chapters/001-opening-bell/paragraphs/999-missing.md"],
      ],
    );

    await rm(path.join(rootPath, "book.md"));
    const doctorWithoutBook = await doctorBook(rootPath);
    assert.ok(
      doctorWithoutBook.issues.some(
        (issue) => issue.code === "orphan-audit-book" && issue.path === "audit/book.md",
      ),
    );
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("queryCanon can describe arcs across chapter ranges", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-query-arc-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Arc Query Book",
      language: "en",
    });

    await createCharacterProfile(rootPath, {
      name: "Lyra Vale",
      roleTier: "main",
      speakingStyle: "Measured and alert.",
      backgroundSummary: "Moves carefully through pressure.",
      functionInBook: "Primary viewpoint anchor.",
    });

    await createCharacterProfile(rootPath, {
      name: "Taren Dane",
      roleTier: "supporting",
      speakingStyle: "Dry and skeptical.",
      backgroundSummary: "Keeps score longer than he admits.",
      functionInBook: "Ally under tension.",
    });

    await createChapter(rootPath, {
      number: 1,
      title: "Harbor Return",
      frontmatter: {
        summary: "Lyra returns under pressure.",
      },
    });

    await createParagraph(rootPath, {
      chapter: "chapter:001-harbor-return",
      number: 1,
      title: "At The Gate",
      body: "Lyra reaches the gate with the harbor already watching.",
    });

    await createChapter(rootPath, {
      number: 2,
      title: "Ledger Fire",
      frontmatter: {
        summary: "Tension becomes alliance.",
      },
    });

    await createParagraph(rootPath, {
      chapter: "chapter:002-ledger-fire",
      number: 1,
      title: "Ash Mark",
      body: "Lyra and Taren compare what the false ledger means.",
    });

    await syncAllResumes(rootPath);

    const chapterOneResumePath = path.join(rootPath, "resumes", "chapters", "001-harbor-return.md");
    const chapterOneResume = await readFile(chapterOneResumePath, "utf8");
    await writeFile(
      chapterOneResumePath,
      chapterOneResume.replace(
        "chapter: chapter:001-harbor-return\n",
        [
          "chapter: chapter:001-harbor-return",
          "state_changes:",
          '  conditions:',
          '    "character:lyra-vale":',
          '      - alert',
          '      - exhausted',
          '  relationship_updates:',
          '    "character:lyra-vale":',
          '      "character:taren-dane": wary-trust',
          '  open_loops_add:',
          '    - find-the-ledger',
          '    - warn-taren-about-the-forgery',
          "",
        ].join("\n"),
      ),
      "utf8",
    );

    const chapterTwoResumePath = path.join(rootPath, "resumes", "chapters", "002-ledger-fire.md");
    const chapterTwoResume = await readFile(chapterTwoResumePath, "utf8");
    await writeFile(
      chapterTwoResumePath,
      chapterTwoResume.replace(
        "chapter: chapter:002-ledger-fire\n",
        [
          "chapter: chapter:002-ledger-fire",
          "state_changes:",
          '  conditions:',
          '    "character:lyra-vale":',
          '      - focused',
          '  relationship_updates:',
          '    "character:lyra-vale":',
          '      "character:taren-dane": guarded-loyalty',
          '  open_loops_add:',
          '    - expose-the-council-ledger',
          '  open_loops_resolved:',
          '    - find-the-ledger',
          "",
        ].join("\n"),
      ),
      "utf8",
    );

    await syncStoryState(rootPath);

    const relationshipArc = await queryCanon(rootPath, "How does Lyra Vale's relationship with Taren Dane change between chapter 1 and chapter 2?");
    const conditionArc = await queryCanon(rootPath, "How does Lyra Vale's condition change between chapter 1 and chapter 2?");
    const openLoopsArc = await queryCanon(rootPath, "What open loops change between chapter 1 and chapter 2?");

    assert.equal(relationshipArc.intent, "state-relationship-arc");
    assert.match(relationshipArc.answer, /wary trust/i);
    assert.match(relationshipArc.answer, /guarded loyalty/i);
    assert.equal(relationshipArc.fromChapter, "chapter:001-harbor-return");
    assert.equal(relationshipArc.toChapter, "chapter:002-ledger-fire");

    assert.equal(conditionArc.intent, "state-condition-arc");
    assert.match(conditionArc.answer, /alert/i);
    assert.match(conditionArc.answer, /focused/i);

    assert.equal(openLoopsArc.intent, "state-open-loops-arc");
    assert.match(openLoopsArc.answer, /find the ledger/i);
    assert.match(openLoopsArc.answer, /expose the council ledger/i);
    assert.match(openLoopsArc.answer, /resolved/i);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("reviseParagraph proposes edits without writing files and suggests continuity review when needed", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-revise-paragraph-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Revision Test Book",
      language: "en",
    });

    await createCharacterProfile(rootPath, {
      name: "Lyra Vale",
      roleTier: "main",
      speakingStyle: "Measured and controlled.",
      backgroundSummary: "Returns to the harbor under pressure.",
      functionInBook: "Primary viewpoint anchor.",
    });

    await createCharacterProfile(rootPath, {
      name: "Taren Dane",
      roleTier: "supporting",
      speakingStyle: "Dry and skeptical.",
      backgroundSummary: "Harbor ally with a long memory.",
      functionInBook: "Pressure point for Lyra's choices.",
    });

    await createLocationProfile(rootPath, {
      name: "Gray Harbor",
      atmosphere: "Salt fog, cold brick, and watchful silence.",
      functionInBook: "Makes every movement feel observed.",
    });

    await createChapter(rootPath, {
      number: 1,
      title: "Pressure At The Gate",
      frontmatter: {
        pov: ["character:lyra-vale"],
      },
    });

    const paragraph = await createParagraph(rootPath, {
      chapter: "chapter:001-pressure-at-the-gate",
      number: 1,
      title: "Watching Walls",
      frontmatter: {
        viewpoint: "character:lyra-vale",
      },
      body: "# Scene\n\nLyra was very tired... and she felt cornered in Gray Harbor. She needed to warn Taren before the watch sealed the gate, and she realized that the registry seal had been pressed at the wrong angle.",
    });

    const result = await reviseParagraph(rootPath, {
      chapter: "chapter:001-pressure-at-the-gate",
      paragraph: "001-watching-walls",
      mode: "tension",
      intensity: "medium",
    });
    const currentParagraph = await readFile(paragraph.filePath, "utf8");

    assert.notEqual(result.proposedBody, result.originalBody);
    assert.match(result.proposedBody, /exhausted/i);
    assert.match(result.sources.join("\n"), /ghostwriters\/default\.md/);
    assert.equal(result.continuityImpact, "clear");
    assert.equal(result.shouldReviewStateChanges, true);
    assert.equal(result.mode, "tension");
    assert.equal(result.intensity, "medium");
    assert.match(JSON.stringify(result.suggestedStateChanges), /character:lyra-vale/);
    assert.match(JSON.stringify(result.suggestedStateChanges), /location:gray-harbor/);
    assert.match(JSON.stringify(result.suggestedStateChanges), /warn-taren/);
    assert.match(JSON.stringify(result.suggestedStateChanges), /registry-seal/);
    assert.ok(result.editorialNotes.length > 0);
    assert.match(currentParagraph, /very tired/);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("reviseChapter proposes a chapter-level plan without writing files", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-revise-chapter-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Revision Chapter Test Book",
      language: "en",
    });

    await createCharacterProfile(rootPath, {
      name: "Lyra Vale",
      roleTier: "main",
      speakingStyle: "Measured and controlled.",
      backgroundSummary: "Moves under surveillance.",
      functionInBook: "Primary viewpoint anchor.",
    });

    await createCharacterProfile(rootPath, {
      name: "Taren Dane",
      roleTier: "supporting",
      speakingStyle: "Dry and skeptical.",
      backgroundSummary: "Knows the harbor's fault lines.",
      functionInBook: "Pressure point and ally.",
    });

    await createLocationProfile(rootPath, {
      name: "Gray Harbor",
      atmosphere: "Salt fog and watchful stone.",
      functionInBook: "Turns arrival into scrutiny.",
    });

    await createChapter(rootPath, {
      number: 1,
      title: "Pressure At The Gate",
      frontmatter: {
        pov: ["character:lyra-vale"],
      },
    });

    await createParagraph(rootPath, {
      chapter: "chapter:001-pressure-at-the-gate",
      number: 1,
      title: "Watching Walls",
      frontmatter: {
        viewpoint: "character:lyra-vale",
      },
      body: "# Scene\n\nLyra was very tired, and she felt cornered in Gray Harbor. She needed to warn Taren before the watch sealed the gate, and she realized that the registry seal had been pressed at the wrong angle.",
    });

    await createParagraph(rootPath, {
      chapter: "chapter:001-pressure-at-the-gate",
      number: 2,
      title: "Low Voices",
      frontmatter: {
        viewpoint: "character:lyra-vale",
      },
      body: "# Scene\n\nTaren kept his voice very low, and Lyra noticed that the fear in his face did not match the calm in his words. She was very alert, and she knew they had to move before the next bell.",
    });

    const result = await reviseChapter(rootPath, {
      chapter: "chapter:001-pressure-at-the-gate",
      mode: "pacing",
      intensity: "medium",
    });
    const firstParagraph = await readFile(path.join(rootPath, "chapters", "001-pressure-at-the-gate", "001-watching-walls.md"), "utf8");

    assert.equal(result.mode, "pacing");
    assert.equal(result.sceneCount, 2);
    assert.ok(result.changedSceneCount >= 1);
    assert.equal(result.overallContinuityImpact, "clear");
    assert.ok(result.chapterDiagnosis.length > 0);
    assert.ok(result.revisionPlan.length > 0);
    assert.ok(result.proposedParagraphs.length >= 1);
    assert.match(JSON.stringify(result.suggestedStateChanges), /warn-taren/i);
    assert.match(JSON.stringify(result.suggestedStateChanges), /character:lyra-vale/);
    assert.match(result.revisionPlan.join("\n"), /Watching Walls|Low Voices/);
    assert.match(firstParagraph, /very tired/);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("asset prompts and renames keep asset folders aligned", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-assets-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Asset Test Book",
      language: "en",
    });

    await createCharacterProfile(rootPath, {
      name: "Lyra Vale",
      roleTier: "main",
      speakingStyle: "Controlled and observant.",
      backgroundSummary: "Raised around covert trade.",
      functionInBook: "Primary viewpoint anchor.",
    });

    await createChapter(rootPath, {
      number: 1,
      title: "The Arrival",
      frontmatter: {
        pov: ["character:lyra-vale"],
      },
    });

    await createParagraph(rootPath, {
      chapter: "chapter:001-the-arrival",
      number: 1,
      title: "At The Gate",
      frontmatter: {
        viewpoint: "character:lyra-vale",
      },
    });

    await createAssetPrompt(rootPath, {
      subject: "character:lyra-vale",
      body: "# Prompt\n\nPortrait of Lyra Vale in harbor light.",
    });

    await createAssetPrompt(rootPath, {
      subject: "chapter:001-the-arrival",
      body: "# Prompt\n\nA cinematic portrait scene for the chapter opener.",
    });

    await createAssetPrompt(rootPath, {
      subject: "paragraph:001-the-arrival:001-at-the-gate",
      body: "# Prompt\n\nLyra arriving at the gate in fog.",
    });

    const sourceImagePath = path.join(rootPath, "source-cover.png");
    await writeFile(sourceImagePath, "fake-image", "utf8");
    await registerAsset(rootPath, {
      subject: "book",
      assetKind: "cover",
      sourceFilePath: sourceImagePath,
      body: "# Prompt\n\nBook cover prompt.",
    });

    await renameEntity(rootPath, {
      kind: "character",
      slugOrId: "lyra-vale",
      newNameOrTitle: "Lyra Voss",
    });

    await renameChapter(rootPath, {
      chapter: "chapter:001-the-arrival",
      newTitle: "The Crossing",
    });

    await renameParagraph(rootPath, {
      chapter: "chapter:001-the-crossing",
      paragraph: "001-at-the-gate",
      newTitle: "At The Bridge",
    });

    const character = await readEntity(rootPath, "character", "lyra-voss");
    const chapter = await readChapter(rootPath, "chapter:001-the-crossing");
    const characterAssetPrompt = await readFile(path.join(rootPath, "assets", "characters", "lyra-voss", "primary.md"), "utf8");
    const paragraphAssetPrompt = await readFile(path.join(rootPath, "assets", "chapters", "001-the-crossing", "paragraphs", "001-at-the-bridge", "primary.md"), "utf8");
    const coverImage = await readFile(path.join(rootPath, "assets", "book", "cover.png"), "utf8");
    const validation = await validateBook(rootPath);

    assert.equal(character.metadata.name, "Lyra Voss");
    assert.deepEqual(character.metadata.former_names, ["Lyra Vale"]);
    assert.match(character.metadata.aliases.join(", "), /Lyra Vale/);
    assert.equal(chapter.metadata.id, "chapter:001-the-crossing");
    assert.equal(chapter.paragraphs[0].metadata.id, "paragraph:001-the-crossing:001-at-the-bridge");
    assert.match(characterAssetPrompt, /subject: character:lyra-voss/);
    assert.match(paragraphAssetPrompt, /subject: paragraph:001-the-crossing:001-at-the-bridge/);
    assert.equal(coverImage, "fake-image");
    assert.equal(validation.valid, true);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("chapter and paragraph renames move Audit companions and rewrite references", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-audit-rename-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Audit Rename Book",
      language: "en",
    });
    await access(path.join(rootPath, "audit", "chapters"));
    await createChapter(rootPath, {
      number: 1,
      title: "The Arrival",
    });
    await createParagraph(rootPath, {
      chapter: "chapter:001-the-arrival",
      number: 1,
      title: "At The Gate",
    });

    const oldAuditRoot = path.join(rootPath, "audit", "chapters", "001-the-arrival");
    await mkdir(path.join(oldAuditRoot, "paragraphs"), { recursive: true });
    await mkdir(path.join(oldAuditRoot, "evidence"), { recursive: true });
    await writeFile(
      path.join(oldAuditRoot, "chapter.md"),
      "# Chapter Audit\n\nKeep this finding for chapter:001-the-arrival and paragraph:001-the-arrival:001-at-the-gate.\n",
      "utf8",
    );
    await writeFile(
      path.join(oldAuditRoot, "paragraphs", "001-at-the-gate.md"),
      "# Paragraph Audit\n\nPreserve this analysis for paragraph:001-the-arrival:001-at-the-gate.\n",
      "utf8",
    );
    await writeFile(path.join(oldAuditRoot, "evidence", "raw.txt"), "unchanged evidence", "utf8");

    await renameChapter(rootPath, {
      chapter: "chapter:001-the-arrival",
      newTitle: "The Crossing",
    });
    await renameParagraph(rootPath, {
      chapter: "chapter:001-the-crossing",
      paragraph: "001-at-the-gate",
      newTitle: "At The Bridge",
    });

    const newAuditRoot = path.join(rootPath, "audit", "chapters", "001-the-crossing");
    const chapterAudit = await readFile(path.join(newAuditRoot, "chapter.md"), "utf8");
    const paragraphAudit = await readFile(path.join(newAuditRoot, "paragraphs", "001-at-the-bridge.md"), "utf8");
    const evidence = await readFile(path.join(newAuditRoot, "evidence", "raw.txt"), "utf8");
    const validation = await validateBook(rootPath);

    assert.match(chapterAudit, /chapter:001-the-crossing/);
    assert.match(chapterAudit, /paragraph:001-the-crossing:001-at-the-bridge/);
    assert.match(paragraphAudit, /Preserve this analysis/);
    assert.match(paragraphAudit, /paragraph:001-the-crossing:001-at-the-bridge/);
    assert.equal(evidence, "unchanged evidence");
    assert.equal(validation.valid, true);
    await assert.rejects(access(oldAuditRoot));
    await assert.rejects(access(path.join(newAuditRoot, "paragraphs", "001-at-the-gate.md")));
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("rewrite operation paths follow chapter and paragraph lifecycle and doctor reports orphans", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-rewrite-operation-"));
  try {
    await initializeBookRepo(rootPath, { title: "Rewrite Operations", language: "en" });
    await createChapter(rootPath, { number: 1, title: "The Arrival" });
    await createParagraph(rootPath, { chapter: "chapter:001-the-arrival", number: 1, title: "At The Gate" });

    const chapterManifest = rewriteOperationManifestPath("chapter", "001-the-arrival", "chapter-op");
    const paragraphManifest = rewriteOperationManifestPath("paragraph", "001-the-arrival", "paragraph-op", "001-at-the-gate");
    const chapterSnapshot = path.join(path.dirname(chapterManifest), "snapshots", "001-at-the-gate-before.md");
    await mkdir(path.join(rootPath, path.dirname(chapterSnapshot)), { recursive: true });
    await mkdir(path.join(rootPath, path.dirname(paragraphManifest)), { recursive: true });
    await writeFile(path.join(rootPath, chapterManifest), "---\ntype: rewriteFromReaderFeedbackOperation\n---\n\nchapter:001-the-arrival\n", "utf8");
    await writeFile(path.join(rootPath, chapterSnapshot), "before", "utf8");
    await writeFile(path.join(rootPath, paragraphManifest), "---\ntype: rewriteFromReaderFeedbackOperation\n---\n\nparagraph:001-the-arrival:001-at-the-gate\n", "utf8");
    await mkdir(path.join(rootPath, "drafts", "001-the-arrival"), { recursive: true });
    await writeFile(path.join(rootPath, "drafts", "001-the-arrival", "001-at-the-gate.md"), "draft", "utf8");
    await mkdir(path.join(rootPath, "evaluations", "readers", "summaries", "paragraphs", "001-the-arrival"), { recursive: true });
    await writeFile(path.join(rootPath, "evaluations", "readers", "summaries", "paragraphs", "001-the-arrival", "001-at-the-gate.md"), "summary", "utf8");

    await renameChapter(rootPath, { chapter: "chapter:001-the-arrival", newTitle: "The Crossing" });
    await renameParagraph(rootPath, { chapter: "chapter:001-the-crossing", paragraph: "001-at-the-gate", newTitle: "At The Bridge" });

    const movedChapterManifest = rewriteOperationManifestPath("chapter", "001-the-crossing", "chapter-op");
    const movedParagraphManifest = rewriteOperationManifestPath("paragraph", "001-the-crossing", "paragraph-op", "001-at-the-bridge");
    await access(path.join(rootPath, movedChapterManifest));
    await access(path.join(rootPath, path.dirname(movedChapterManifest), "snapshots", "001-at-the-bridge-before.md"));
    await access(path.join(rootPath, movedParagraphManifest));
    await access(path.join(rootPath, "drafts", "001-the-crossing", "001-at-the-bridge.md"));
    await access(path.join(rootPath, "evaluations", "readers", "summaries", "paragraphs", "001-the-crossing", "001-at-the-bridge.md"));
    assert.equal(parseRewriteOperationPath(movedParagraphManifest)?.paragraphSlug, "001-at-the-bridge");

    const orphan = rewriteOperationManifestPath("paragraph", "999-missing", "orphan-op", "001-missing");
    await mkdir(path.join(rootPath, path.dirname(orphan)), { recursive: true });
    await writeFile(path.join(rootPath, orphan), "---\ntype: rewriteFromReaderFeedbackOperation\n---\n", "utf8");
    const doctor = await doctorBook(rootPath);
    assert.ok(doctor.issues.some((issue) => issue.code === "orphan-rewrite-operation" && issue.path === orphan));
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("upgradeBookRepo refreshes managed scaffolding and preserves author files", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-upgrade-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Upgrade Test Book",
      language: "it",
    });
    await initializeProjectTooling(rootPath);

    await createChapter(rootPath, {
      number: 1,
      title: "Upgrade Arrival",
      body: "# Purpose\n\nPlaceholder chapter body.",
    });
    await createParagraph(rootPath, {
      chapter: "chapter:001-upgrade-arrival",
      number: 1,
      title: "Linked Scene",
      body: "# Scene\n\nPlaceholder scene body.",
    });
    await createParagraphDraft(rootPath, {
      chapter: "chapter:001-upgrade-arrival",
      number: 2,
      title: "Linked Draft",
      body: "# Rough Scene\n\nPlaceholder draft body.",
    });

    await writeFile(path.join(rootPath, "opencode.jsonc"), '{"legacy":true}\n', "utf8");
    await writeFile(path.join(rootPath, ".opencode", "commands", "resume-book.md"), "old command\n", "utf8");
    await writeFile(path.join(rootPath, "guidelines", "writing-style.md"), "# Custom Writing Style\n\nKeep this intact.\n", "utf8");
    await writeFile(path.join(rootPath, "guidelines", "prose.md"), "# Legacy Prose\n", "utf8");
    await writeFile(path.join(rootPath, "guidelines", "style.md"), "# Legacy Style\n", "utf8");
    await writeFile(path.join(rootPath, "guidelines", "voices.md"), "# Legacy Voices\n", "utf8");
    await writeFile(path.join(rootPath, "guidelines", "chapter-rules.md"), "# Legacy Chapter Rules\n", "utf8");
    await writeFile(path.join(rootPath, "guidelines", "structure.md"), "# Legacy Structure\n", "utf8");
    await mkdir(path.join(rootPath, "guidelines", "styles"), { recursive: true });
    await writeFile(path.join(rootPath, "guidelines", "styles", "legacy.md"), "# Legacy Style Profile\n", "utf8");
    await writeFile(
      path.join(rootPath, "chapters", "001-upgrade-arrival", "chapter.md"),
      (await readFile(path.join(rootPath, "chapters", "001-upgrade-arrival", "chapter.md"), "utf8")).replace(
        "Placeholder chapter body.",
        "[Lyra Vale](../../characters/lyra-vale/) reaches [Gray Harbor](../../locations/gray-harbor/).",
      ),
      "utf8",
    );
    await writeFile(
      path.join(rootPath, "chapters", "001-upgrade-arrival", "001-linked-scene.md"),
      (await readFile(path.join(rootPath, "chapters", "001-upgrade-arrival", "001-linked-scene.md"), "utf8")).replace(
        "Placeholder scene body.",
        "[Brass Key](../../items/brass-key/) stays hidden beside the [external archive](https://example.com/archive).",
      ),
      "utf8",
    );
    await writeFile(
      path.join(rootPath, "drafts", "001-upgrade-arrival", "002-linked-draft.md"),
      (await readFile(path.join(rootPath, "drafts", "001-upgrade-arrival", "002-linked-draft.md"), "utf8")).replace(
        "Placeholder draft body.",
        "[Mariamne](../../characters/mariamne-ii/) studies the [Harbor Lockdown](../../timelines/events/harbor-lockdown/).",
      ),
      "utf8",
    );

    const bookUpgrade = await upgradeBookRepo(rootPath);
    const toolingUpgrade = await upgradeProjectTooling(rootPath);
    const result = { ...bookUpgrade, updated: [...bookUpgrade.updated, ...toolingUpgrade.updated] };
    const opencodeConfig = await readFile(path.join(rootPath, "opencode.jsonc"), "utf8");
    const resumeCommand = await readFile(path.join(rootPath, ".opencode", "commands", "resume-book.md"), "utf8");
    const chapterFile = await readFile(path.join(rootPath, "chapters", "001-upgrade-arrival", "chapter.md"), "utf8");
    const paragraphFile = await readFile(path.join(rootPath, "chapters", "001-upgrade-arrival", "001-linked-scene.md"), "utf8");
    const draftFile = await readFile(path.join(rootPath, "drafts", "001-upgrade-arrival", "002-linked-draft.md"), "utf8");

    assert.match(opencodeConfig, /"legacy": true/);
    assert.match(opencodeConfig, /\.github\/copilot-instructions\.md/);
    assert.match(resumeCommand, /resume_book_context/);
    assert.match(result.updated.join("\n"), /resume-book\.md/);
    assert.match(result.updated.join("\n"), /opencode\.jsonc/);
    assert.equal(result.migrated.includes("chapters/001-upgrade-arrival/001-linked-scene.md"), true);
    assert.equal(result.migrated.includes("chapters/001-upgrade-arrival/chapter.md"), true);
    assert.equal(result.migrated.includes("drafts/001-upgrade-arrival/002-linked-draft.md"), true);
    assert.equal(result.migrated.includes("guidelines/writing-style.md"), true);
    assert.equal(await access(path.join(rootPath, "guidelines", "writing-style.md")).then(() => true).catch(() => false), false);
    assert.equal(await access(path.join(rootPath, "guidelines", "prose.md")).then(() => true).catch(() => false), false);
    assert.equal(await access(path.join(rootPath, "guidelines", "styles")).then(() => true).catch(() => false), false);
    assert.equal((await validateBook(rootPath)).valid, true);
    assert.match(chapterFile, /Lyra Vale reaches Gray Harbor\./);
    assert.doesNotMatch(chapterFile, /\]\(\.\.\/\.\.\/(characters|locations)\//);
    assert.match(paragraphFile, /Brass Key stays hidden beside the \[external archive\]\(https:\/\/example\.com\/archive\)\./);
    assert.doesNotMatch(paragraphFile, /\]\(\.\.\/\.\.\/items\//);
    assert.match(draftFile, /Mariamne studies the Harbor Lockdown\./);
    assert.doesNotMatch(draftFile, /\]\(\.\.\/\.\.\/(characters|timelines)\//);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("upgradeBookRepo creates and selects a default ghostwriter, removes old styles, and preserves profiles", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-upgrade-ghostwriter-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Upgrade Style Book",
      language: "en",
    });

    await rm(path.join(rootPath, "ghostwriters", "default.md"), { force: true });
    const bookPath = path.join(rootPath, "book.md");
    await writeFile(bookPath, (await readFile(bookPath, "utf8")).replace("ghostwriter: default\n", ""), "utf8");
    await writeFile(path.join(rootPath, "writing-style.md"), "# Old Style\n\nDo not import me.\n", "utf8");

    const firstUpgrade = await upgradeBookRepo(rootPath);
    const generatedGhostwriter = await readFile(path.join(rootPath, "ghostwriters", "default.md"), "utf8");
    const upgradedBook = await readFile(bookPath, "utf8");
    assert.match(generatedGhostwriter, /writing_style:/);
    assert.doesNotMatch(generatedGhostwriter, /Do not import me/);
    assert.match(upgradedBook, /ghostwriter: default/);
    assert.equal(firstUpgrade.created.includes("ghostwriters/default.md"), true);

    await writeFile(path.join(rootPath, "ghostwriters", "default.md"), "---\ntype: ghostwriter\nid: ghostwriter:default\nname: Custom\n---\n\nDo not overwrite me.\n", "utf8");

    await upgradeBookRepo(rootPath);
    const preservedGhostwriter = await readFile(path.join(rootPath, "ghostwriters", "default.md"), "utf8");
    assert.match(preservedGhostwriter, /Do not overwrite me/);
    assert.equal(await access(path.join(rootPath, "writing-style.md")).then(() => true).catch(() => false), false);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("validateBook rejects missing ghostwriter references and mismatched profile ids", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-ghostwriter-validation-"));
  try {
    await initializeBookRepo(rootPath, { title: "Validation Book", language: "en" });
    await createChapter(rootPath, { number: 1, title: "Opening", body: "Opening body." });
    const chapterPath = path.join(rootPath, "chapters", "001-opening", "chapter.md");
    await writeFile(chapterPath, (await readFile(chapterPath, "utf8")).replace("pov: []", "pov: []\nghostwriter: missing"), "utf8");
    await writeFile(path.join(rootPath, "ghostwriters", "default.md"), (await readFile(path.join(rootPath, "ghostwriters", "default.md"), "utf8")).replace("id: ghostwriter:default", "id: ghostwriter:wrong"), "utf8");

    const validation = await validateBook(rootPath);
    assert.equal(validation.valid, false);
    assert.equal(validation.errors.some((entry) => entry.path === "chapters/001-opening/chapter.md" && entry.message.includes("ghostwriters/missing.md")), true);
    assert.equal(validation.errors.some((entry) => entry.path === "ghostwriters/default.md" && entry.message.includes("ghostwriter:default")), true);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("queryCanon uses the book language lexicon while keeping English fallback", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-query-language-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Italian Query Book",
      language: "it",
    });

    await createCharacterProfile(rootPath, {
      name: "Lyra Vale",
      roleTier: "main",
      speakingStyle: "Measured and alert.",
      backgroundSummary: "Moves carefully through pressure.",
      functionInBook: "Primary viewpoint anchor.",
    });

    await createCharacterProfile(rootPath, {
      name: "Taren Dane",
      roleTier: "supporting",
      speakingStyle: "Dry and skeptical.",
      backgroundSummary: "Keeps score longer than he admits.",
      functionInBook: "Ally under tension.",
    });

    await createChapter(rootPath, { number: 1, title: "Ritorno" });
    await createChapter(rootPath, { number: 2, title: "Braci" });
    await syncAllResumes(rootPath);

    const chapterOneResumePath = path.join(rootPath, "resumes", "chapters", "001-ritorno.md");
    const chapterTwoResumePath = path.join(rootPath, "resumes", "chapters", "002-braci.md");
    const chapterOneResume = await readFile(chapterOneResumePath, "utf8");
    const chapterTwoResume = await readFile(chapterTwoResumePath, "utf8");
    await writeFile(
      chapterOneResumePath,
      chapterOneResume.replace(
        "chapter: chapter:001-ritorno\n",
        [
          "chapter: chapter:001-ritorno",
          "state_changes:",
          '  relationship_updates:',
          '    "character:lyra-vale":',
          '      "character:taren-dane": wary-trust',
          "",
        ].join("\n"),
      ),
      "utf8",
    );
    await writeFile(
      chapterTwoResumePath,
      chapterTwoResume.replace(
        "chapter: chapter:002-braci\n",
        [
          "chapter: chapter:002-braci",
          "state_changes:",
          '  relationship_updates:',
          '    "character:lyra-vale":',
          '      "character:taren-dane": guarded-loyalty',
          "",
        ].join("\n"),
      ),
      "utf8",
    );

    await syncStoryState(rootPath);

    const relationshipArc = await queryCanon(rootPath, "Come cambia il rapporto tra Lyra Vale e Taren Dane tra capitolo 1 e capitolo 2?");

    assert.equal(relationshipArc.intent, "state-relationship-arc");
    assert.equal(relationshipArc.fromChapter, "chapter:001-ritorno");
    assert.equal(relationshipArc.toChapter, "chapter:002-braci");
    assert.match(relationshipArc.answer, /wary trust/i);
    assert.match(relationshipArc.answer, /guarded loyalty/i);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("story prose normalizes internal canon markdown links into plain text on write", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-plain-mentions-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Plain Mention Book",
      language: "en",
    });

    await createChapter(rootPath, {
      number: 1,
      title: "Linked Arrival",
      body: "# Purpose\n\n[Lyra Vale](../../characters/lyra-vale/) reaches [Gray Harbor](../../locations/gray-harbor/).",
    });
    await createParagraph(rootPath, {
      chapter: "chapter:001-linked-arrival",
      number: 1,
      title: "Gate Ledger",
      body: "# Scene\n\n[Lyra Vale](character:lyra-vale) hides the [Brass Key](../../items/brass-key.md) and keeps an [external archive](https://example.com/archive).",
    });
    await updateParagraph(rootPath, {
      chapter: "chapter:001-linked-arrival",
      paragraph: "001-gate-ledger",
      appendBody: "[Harbor Council](../factions/harbor-council/) waits behind the glass.",
    });
    await createParagraphDraft(rootPath, {
      chapter: "chapter:001-linked-arrival",
      number: 2,
      title: "Draft Watch",
      body: "# Rough Scene\n\n[Mariamne](../../characters/mariamne-ii/) studies the [Harbor Lockdown](../../timelines/events/harbor-lockdown/).",
    });
    await createParagraphFromDraft(rootPath, {
      chapter: "chapter:001-linked-arrival",
      paragraph: "002-draft-watch",
    });

    const chapterFile = await readFile(path.join(rootPath, "chapters", "001-linked-arrival", "chapter.md"), "utf8");
    const paragraphFile = await readFile(path.join(rootPath, "chapters", "001-linked-arrival", "001-gate-ledger.md"), "utf8");
    const draftFile = await readFile(path.join(rootPath, "drafts", "001-linked-arrival", "002-draft-watch.md"), "utf8");
    const promotedFile = await readFile(path.join(rootPath, "chapters", "001-linked-arrival", "002-draft-watch.md"), "utf8");

    assert.match(chapterFile, /Lyra Vale reaches Gray Harbor\./);
    assert.doesNotMatch(chapterFile, /\]\(\.\.\/\.\.\/(characters|locations)\//);
    assert.match(paragraphFile, /Lyra Vale hides the Brass Key/);
    assert.match(paragraphFile, /Harbor Council waits behind the glass\./);
    assert.match(paragraphFile, /\[external archive\]\(https:\/\/example\.com\/archive\)/);
    assert.doesNotMatch(paragraphFile, /character:lyra-vale/);
    assert.doesNotMatch(paragraphFile, /\]\((?:\.\.\/)?(?:characters|items|factions)\//);
    assert.match(draftFile, /Mariamne studies the Harbor Lockdown\./);
    assert.doesNotMatch(draftFile, /\]\(\.\.\/\.\.\/(characters|timelines)\//);
    assert.match(promotedFile, /Mariamne studies the Harbor Lockdown\./);
    assert.doesNotMatch(promotedFile, /\]\(\.\.\/\.\.\/(characters|timelines)\//);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("writing contexts stay scoped to story so far without leaking later scenes or chapters", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-point-in-time-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Point In Time Book",
      language: "en",
    });

    await createChapter(rootPath, {
      number: 1,
      title: "Harbor Arrival",
      frontmatter: {
        summary: "Lyra reaches the harbor under rain.",
      },
      body: "# Purpose\n\nOpen with rain and scrutiny.",
    });
    await createParagraph(rootPath, {
      chapter: "chapter:001-harbor-arrival",
      number: 1,
      title: "Rain Gate",
      frontmatter: {
        summary: "Lyra enters through the rain gate.",
      },
      body: "# Scene\n\nRain clung to the harbor gate as Lyra arrived.",
    });

    await createChapter(rootPath, {
      number: 2,
      title: "Ledger Suspicion",
      frontmatter: {
        summary: "Lyra notices the ledger has been touched.",
      },
      body: "# Purpose\n\nTighten suspicion around the records.",
    });
    await createParagraph(rootPath, {
      chapter: "chapter:002-ledger-suspicion",
      number: 1,
      title: "Broken Seal",
      frontmatter: {
        summary: "Lyra spots the broken wax before speaking.",
      },
      body: "# Scene\n\nLyra saw the broken wax before anyone answered her.",
    });
    await createParagraph(rootPath, {
      chapter: "chapter:002-ledger-suspicion",
      number: 2,
      title: "Tense Exchange",
      frontmatter: {
        summary: "Lyra presses the clerk without blinking.",
      },
      body: "# Scene\n\nLyra asked the clerk who had touched the ledger.",
    });
    await createParagraph(rootPath, {
      chapter: "chapter:002-ledger-suspicion",
      number: 3,
      title: "Future Alarm",
      frontmatter: {
        summary: "A bell rings from the tower after the exchange.",
      },
      body: "# Scene\n\nThe bell from the tower rang after the exchange was over.",
    });

    await createChapter(rootPath, {
      number: 3,
      title: "Bell Tower Betrayal",
      frontmatter: {
        summary: "A bell tower betrayal exposes the next move.",
      },
      body: "# Purpose\n\nFuture betrayal at the bell tower.",
    });

    await syncAllResumes(rootPath);
    await syncPlot(rootPath);

    const chapterContext = await buildChapterWritingContext(rootPath, "chapter:002-ledger-suspicion");
    const paragraphContext = await buildParagraphWritingContext(rootPath, "chapter:002-ledger-suspicion", "002-tense-exchange");
    const resumeContext = await buildResumeBookContext(rootPath, {
      chapter: "chapter:002-ledger-suspicion",
      paragraph: "002-tense-exchange",
    });

    assert.match(chapterContext.text, /Story so far before this chapter/);
    assert.match(chapterContext.text, /Stable book context/);
    assert.match(chapterContext.text, /Lyra reaches the harbor under rain/);
    assert.doesNotMatch(chapterContext.text, /bell tower betrayal/i);
    assert.doesNotMatch(chapterContext.text, /Future betrayal at the bell tower/i);

    assert.match(paragraphContext.text, /Prior scenes in this chapter before this paragraph/);
    assert.match(paragraphContext.text, /Lyra spots the broken wax before speaking/);
    assert.match(paragraphContext.text, /Lyra asked the clerk who had touched the ledger/);
    assert.doesNotMatch(paragraphContext.text, /A bell rings from the tower after the exchange/);
    assert.doesNotMatch(paragraphContext.text, /bell tower betrayal/i);

    assert.match(resumeContext.text, /before paragraph 002-tense-exchange/);
    assert.match(resumeContext.text, /Stable book context/);
    assert.match(resumeContext.text, /Lyra spots the broken wax before speaking/);
    assert.doesNotMatch(resumeContext.text, /A bell rings from the tower after the exchange/);
    assert.doesNotMatch(resumeContext.text, /bell tower betrayal/i);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("writing contexts resolve selected ghostwriters and include profile frontmatter and body", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-ghostwriter-context-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Style Profile Test Book",
      language: "en",
    });

    await createChapter(rootPath, {
      number: 1,
      title: "Default Voice Chapter",
    });

    const defaultContext = await buildChapterWritingContext(rootPath, "chapter:001-default-voice-chapter");

    await createChapterDraft(rootPath, {
      number: 2,
      title: "Glass Confession",
      frontmatter: { ghostwriter: "intimate-confession" },
      body: "# Rough Intent\n\nMake the confession intimate and immediate.",
    });

    await writeFile(
      path.join(rootPath, "ghostwriters", "intimate-confession.md"),
      `---
type: ghostwriter
id: ghostwriter:intimate-confession
name: Intimate Confession
writing_style: Use first-person pressure anchored in physical detail.
punctuation_style: Use em dashes only for interruptions.
influences: []
strengths: []
avoid: []
temperature: 0.7
---

Keep physicality close to the speaking body.
`,
      "utf8",
    );

    const styledContext = await buildChapterWritingContext(rootPath, "chapter:002-glass-confession");
    const promoted = await createChapterFromDraft(rootPath, {
      chapter: "chapter:002-glass-confession",
      body: "# Purpose\n\nKeep the narration close and confessional.",
    });
    const styledChapter = await readChapter(rootPath, "chapter:002-glass-confession");
    await createParagraph(rootPath, {
      chapter: "chapter:002-glass-confession",
      number: 1,
      title: "Confession",
      body: "I kept my hand on the glass while I told the truth.",
    });
    const evaluationContext = await prepareParagraphEvaluation(
      rootPath,
      "chapter:002-glass-confession",
      "001-confession",
    );

    assert.match(defaultContext.text, /Selected ghostwriter: Default Ghostwriter/);
    assert.match(defaultContext.text, /Source: ghostwriters\/default\.md/);
    assert.match(styledContext.text, /Selected ghostwriter: Intimate Confession/);
    assert.match(styledContext.text, /Source: ghostwriters\/intimate-confession\.md/);
    assert.match(styledContext.text, /Writing style: Use first-person pressure anchored in physical detail/);
    assert.match(styledContext.text, /Punctuation style: Use em dashes only for interruptions/);
    assert.match(styledContext.text, /Keep physicality close to the speaking body/);
    assert.match(evaluationContext.styleGuidelinesText, /Writing style: Use first-person pressure anchored in physical detail/);
    assert.match(evaluationContext.styleGuidelinesText, /Punctuation style: Use em dashes only for interruptions/);
    assert.match(evaluationContext.styleGuidelinesText, /Keep physicality close to the speaking body/);
    assert.equal(styledChapter.metadata.title, "Glass Confession");
    assert.match(promoted.filePath, /chapter\.md$/);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("findWikipediaResearchSnapshot reuses saved research before a fresh fetch is needed", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-research-reuse-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Research Reuse Book",
      language: "en",
    });

    const savedPath = await writeWikipediaResearchSnapshot(rootPath, {
      title: "Venice",
      pageUrl: "https://en.wikipedia.org/wiki/Venice",
      summary: "Venice is built across a lagoon.",
      body: "Description: Existing research snapshot.",
    });

    const snapshot = await findWikipediaResearchSnapshot(rootPath, {
      title: "Venice",
    });

    assert.equal(snapshot?.filePath, savedPath);
    assert.match(snapshot?.relativePath ?? "", /research\/wikipedia\/venice\.md/);
    assert.equal(snapshot?.sourceUrl, "https://en.wikipedia.org/wiki/Venice");
    assert.match(snapshot?.retrievedAt ?? "", /^\d{4}-\d{2}-\d{2}T/);
    assert.match(snapshot?.body ?? "", /Existing research snapshot/);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("draft workflow can assemble writing context and promote drafts into final prose", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-drafts-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Draft Test Book",
      language: "en",
    });

    await createChapterDraft(rootPath, {
      number: 1,
      title: "The Threshold",
      frontmatter: {
        summary: "Rough opening chapter summary.",
        pov: ["character:livia-sarne"],
      },
      body: "# Rough Intent\n\nOpen with suspicion and control.\n\n# Rough Beats\n\n- Livia reaches the gate.\n- She notices a change in the ledgers.",
    });

    await createParagraphDraft(rootPath, {
      chapter: "chapter:001-the-threshold",
      number: 1,
      title: "At The Gate",
      frontmatter: {
        summary: "Rough first-scene summary.",
        viewpoint: "character:livia-sarne",
      },
      body: "# Rough Scene\n\nLivia sees the broken seal and realizes someone touched the ledger before she arrived.",
    });

    await saveBookWorkItem(rootPath, {
      bucket: "notes",
      title: "Registry tension",
      body: "Remember that Livia has a strained relationship with the harbor ledgers.",
    });
    await updateBookNotes(rootPath, {
      target: "story-design",
      appendBody: "## Main Arcs\n\n- Suspicion around the ledgers must intertwine with the hidden-identity arc.",
    });
    await saveChapterDraftWorkItem(rootPath, {
      chapter: "chapter:001-the-threshold",
      bucket: "notes",
      title: "Arrival pressure",
      body: "Keep the pressure high as soon as Livia reaches the gate.",
    });

    const context = await buildParagraphWritingContext(rootPath, "chapter:001-the-threshold", "001-at-the-gate");
    const chapterResult = await createChapterFromDraft(rootPath, {
      chapter: "chapter:001-the-threshold",
      body: "# Purpose\n\nOpen the novel with pressure and suspicion.",
    });
    const paragraphResult = await createParagraphFromDraft(rootPath, {
      chapter: "chapter:001-the-threshold",
      paragraph: "001-at-the-gate",
      body: "# Scene\n\nLivia set her hand on the ledger and knew from the broken wax that someone had arrived before her.",
    });

    await writeFile(
      path.join(rootPath, "conversations", "RESUME.md"),
      "# Conversation Resume\n\nLatest focus: open the novel with suspicion and control.\n",
      "utf8",
    );
    await writeFile(
      path.join(rootPath, "conversations", "CONTINUATION.md"),
      "# Continuation\n\nResume from Livia, the gate, and the ledger doubt.\n",
      "utf8",
    );
    await writeFile(
      path.join(rootPath, "conversations", "sessions", "20260310-0000--la-soglia--abc.md"),
      "# Conversation Export\n\nLivia needs to enter the page under immediate tension.\n",
      "utf8",
    );

    const resumeContext = await buildResumeBookContext(rootPath);

    const chapter = await readChapter(rootPath, "chapter:001-the-threshold");

    assert.match(context.text, /Source: ghostwriters\/default\.md/);
    assert.match(context.text, /story-design\.md/);
    assert.match(context.text, /notes\.md/);
    assert.match(context.text, /strained relationship with the harbor ledgers/);
    assert.match(context.text, /hidden-identity arc/);
    assert.match(context.text, /Keep the pressure high as soon as Livia reaches the gate/);
    assert.match(context.text, /plot\.md/);
    assert.match(context.text, /Rough Scene/);
    assert.match(resumeContext.text, /Conversation Resume/);
    assert.match(resumeContext.text, /Livia needs to enter the page/);
    assert.equal(chapterResult.frontmatter.summary, "Rough opening chapter summary.");
    assert.equal(paragraphResult.frontmatter.summary, "Rough first-scene summary.");
    assert.equal(chapter.paragraphs[0].metadata.viewpoint, "character:livia-sarne");
    assert.match(chapter.paragraphs[0].body, /broken wax/);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("structured ideas and notes can be promoted out of active queues while preserving an archive", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-ideas-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Ideas Test Book",
      language: "en",
    });

    await createChapterDraft(rootPath, {
      number: 1,
      title: "Opening Move",
      body: "# Rough Intent\n\nOpen under pressure.",
    });

    const bookIdea = await saveBookWorkItem(rootPath, {
      bucket: "ideas",
      title: "Ledger crack",
      body: "Let the forged ledger crack open the larger conspiracy.",
      tags: ["plot", "mystery"],
      status: "review",
    });

    const promotedIdea = await promoteBookWorkItem(rootPath, {
      source: "ideas",
      entryId: bookIdea.entry.id,
      promotedTo: "story-design",
      target: "story-design",
    });

    const chapterIdea = await saveChapterDraftWorkItem(rootPath, {
      chapter: "chapter:001-opening-move",
      bucket: "ideas",
      title: "Watch pattern",
      body: "Show the altered watch pattern before the first line of dialogue.",
    });

    const promotedChapterIdea = await promoteChapterDraftWorkItem(rootPath, {
      chapter: "chapter:001-opening-move",
      source: "ideas",
      entryId: chapterIdea.entry.id,
      promotedTo: "draft:chapter:001-opening-move",
      target: "notes",
    });

    const context = await buildChapterWritingContext(rootPath, "chapter:001-opening-move");
    const ideasDocument = await readFile(path.join(rootPath, "ideas.md"), "utf8");
    const promotedDocument = await readFile(path.join(rootPath, "promoted.md"), "utf8");
    const chapterIdeasDocument = await readFile(path.join(rootPath, "drafts", "001-opening-move", "ideas.md"), "utf8");
    const chapterPromotedDocument = await readFile(path.join(rootPath, "drafts", "001-opening-move", "promoted.md"), "utf8");
    const storyDesignDocument = await readFile(path.join(rootPath, "story-design.md"), "utf8");
    const chapterNotesDocument = await readFile(path.join(rootPath, "drafts", "001-opening-move", "notes.md"), "utf8");

    assert.match(ideasDocument, /bucket: ideas/);
    assert.doesNotMatch(ideasDocument, /Ledger crack/);
    assert.match(promotedDocument, /Ledger crack/);
    assert.match(promotedDocument, /promoted_to: story-design/);
    assert.match(storyDesignDocument, /Promoted: Ledger crack/);

    assert.doesNotMatch(chapterIdeasDocument, /Watch pattern/);
    assert.match(chapterPromotedDocument, /Watch pattern/);
    assert.match(chapterPromotedDocument, /promoted_to: draft:chapter:001-opening-move/);
    assert.match(chapterNotesDocument, /Watch pattern/);

    assert.match(context.text, /Chapter draft notes/);
    assert.match(context.text, /Watch pattern/);
    assert.doesNotMatch(context.text, /Ledger crack: Let the forged ledger crack open the larger conspiracy/);
    assert.equal(promotedIdea.targetFilePath?.endsWith("story-design.md"), true);
    assert.equal(promotedChapterIdea.targetFilePath?.endsWith(path.join("drafts", "001-opening-move", "notes.md")), true);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});

test("dialogue action beat review works beat by beat and apply updates only confirmed beats", async () => {
  const rootPath = await mkdtemp(path.join(os.tmpdir(), "narrarium-dialogue-beats-"));

  try {
    await initializeBookRepo(rootPath, {
      title: "Dialogue Beat Book",
      language: "it",
    });

    await createCharacterProfile(rootPath, {
      name: "Sergio",
      roleTier: "supporting",
      speakingStyle: "Pushes with calm insistence until he gets an answer.",
      backgroundSummary: "Uses physical contact to take space when he feels control slipping.",
      functionInBook: "Press the emotional boundaries of the scene.",
      traits: ["controlling", "vain"],
      desires: ["obtain emotional obedience"],
      fears: ["losing control of the situation"],
      mannerisms: [],
    });
    await createCharacterProfile(rootPath, {
      name: "Federica",
      roleTier: "supporting",
      speakingStyle: "Cuts the exchange short when pressure corners her.",
      backgroundSummary: "Defends her boundaries with abrupt physical reactions when she feels invaded.",
      functionInBook: "Resist Sergio's pressure in the exchange.",
      traits: ["guarded", "reactive"],
      desires: ["maintain autonomy"],
      fears: ["being controlled"],
      mannerisms: [],
    });

    await createChapter(rootPath, {
      number: 1,
      title: "Pressione",
      frontmatter: {
        pov: ["character:federica"],
      },
      body: "# Purpose\n\nIncrease the physical pressure of the exchange.",
    });

    await createParagraph(rootPath, {
      chapter: "chapter:001-pressione",
      number: 1,
      title: "Le mani",
      frontmatter: {
        viewpoint: "character:federica",
      },
      body: [
        "Sergio si spostò i suoi bellissimi capelli da un lato.",
        "«Come stai?» esclamò.",
        "Federica si girò di scatto.",
        "«Benissimo, oggi è una grande giornata».",
        "Sergio si avvicinò con la sua mano destra e le prese la sua mano sinistra.",
        "«Vuoi rendermi felice almeno oggi?»",
        "Federica indietreggiò e andò a sbattere contro il muro.",
        "«Ma sei matto, farmi una richiesta del genere proprio oggi».",
      ].join("\n"),
    });

    const review = await reviewDialogueActionBeats(rootPath, {
      chapter: "chapter:001-pressione",
      paragraph: "001-le-mani",
    });

    assert.equal(review.beatProposals.length, 4);
    assert.match(review.sources.join("\n"), /characters\/sergio\.md/);
    assert.match(review.sources.join("\n"), /characters\/federica\.md/);
    assert.ok(review.beatProposals.some((beat) => beat.purposeAssessment !== "strong"));
    assert.ok(review.beatProposals.every((beat) => beat.choices.some((choice) => choice.usesSaidFallback)));
    assert.ok(review.previewBody !== review.originalBody);
    assert.ok(review.ticSuggestions.length >= 1);

    const selections = review.beatProposals.map((beat) => ({
      beatId: beat.beatId,
      choiceId: beat.recommendedChoiceId,
    }));

    const applied = await applyDialogueActionBeats(rootPath, {
      chapter: "chapter:001-pressione",
      paragraph: "001-le-mani",
      reviewId: review.reviewId,
      expectedParagraphHash: review.paragraphHash,
      selections,
    });

    const paragraph = await readChapter(rootPath, "chapter:001-pressione");
    const updatedBody = paragraph.paragraphs[0].body;

    assert.equal(applied.changedBeatCount, 4);
    assert.equal(applied.updatedBody, updatedBody);
    assert.match(updatedBody, /ridusse la distanza|allungò la mano|cercando col muro una distanza/);
    assert.doesNotMatch(updatedBody, /bellissimi capelli/);
  } finally {
    await rm(rootPath, { recursive: true, force: true });
  }
});
