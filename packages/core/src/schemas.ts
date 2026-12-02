import { z } from "zod";
import { ENTITY_TYPES } from "./constants.js";

const canonSchema = z.enum(["draft", "canon", "deprecated"]);
const imageOrientationSchema = z.enum(["portrait", "landscape", "square"]);

const yamlDateStringSchema = z.union([z.string(), z.date()]).transform((value) =>
  typeof value === "string" ? value : value.toISOString(),
);

const hiddenCanonFields = {
  secret_refs: z.array(z.string()).default([]),
  private_notes: z.string().optional(),
  reveal_in: z.string().optional(),
  known_from: z.string().optional(),
};

const pronunciationFields = {
  pronunciation: z.string().optional(),
  spoken_name: z.string().optional(),
  tts_label: z.string().optional(),
};

export const characterRoleTierSchema = z.enum([
  "main",
  "supporting",
  "secondary",
  "minor",
  "background",
]);

export const characterStoryRoleSchema = z.enum([
  "protagonist",
  "deuteragonist",
  "antagonist",
  "mentor",
  "ally",
  "love-interest",
  "foil",
  "comic-relief",
  "other",
]);

const baseSchema = z
  .object({
    id: z.string().min(1),
    type: z.string().min(1),
    ...pronunciationFields,
    status: z.string().optional(),
    canon: canonSchema.default("draft"),
    tags: z.array(z.string()).default([]),
    refs: z.array(z.string()).default([]),
    sources: z.array(z.string()).default([]),
    historical: z.boolean().default(false),
  })
  .passthrough();

export const bookSchema = z
  .object({
    type: z.literal("book"),
    id: z.literal("book"),
    title: z.string().min(1),
    author: z.string().optional(),
    language: z.string().default("en"),
    genre: z.string().optional(),
    audience: z.string().optional(),
    ghostwriter: z.string().min(1).optional(),
    ...pronunciationFields,
    canon: canonSchema.default("draft"),
  })
  .passthrough();

export const plotSchema = z
  .object({
    type: z.literal("plot"),
    id: z.literal("plot:main"),
    title: z.string().min(1),
  })
  .passthrough();

export const contextSchema = z
  .object({
    type: z.literal("context").default("context"),
    id: z.literal("context:book").default("context:book"),
    title: z.string().min(1).default("Book Context"),
  })
  .passthrough();

export const workItemEntrySchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    body: z.string().default(""),
    status: z.enum(["active", "review", "resolved", "rejected", "promoted"]).default("active"),
    tags: z.array(z.string()).default([]),
    created_at: yamlDateStringSchema,
    updated_at: yamlDateStringSchema,
    source_kind: z.enum(["idea", "note"]).optional(),
    promoted_to: z.string().optional(),
    promoted_at: yamlDateStringSchema.optional(),
  })
  .passthrough();

export const noteSchema = z
  .object({
    type: z.literal("note").default("note"),
    id: z.string().min(1),
    title: z.string().min(1),
    scope: z.enum(["book", "story-design", "chapter-draft"]).default("book"),
    bucket: z.enum(["notes", "ideas", "promoted", "story-design"]).default("notes"),
    chapter: z.string().optional(),
    entries: z.array(workItemEntrySchema).default([]),
  })
  .passthrough();

export const guidelineSchema = z
  .object({
    type: z.literal("guideline"),
    id: z.string().min(1),
    title: z.string().min(1),
    scope: z.string().default("global"),
  })
  .passthrough();

export const ghostwriterSchema = z
  .object({
    type: z.literal("ghostwriter"),
    id: z.string().min(1),
    name: z.string().min(1),
    language: z.string().optional(),
    tone: z.string().optional(),
    voice: z.string().optional(),
    pov_default: z.string().optional(),
    tense_default: z.string().optional(),
    sentence_rhythm: z.string().optional(),
    dialogue_style: z.string().optional(),
    vocabulary: z.string().optional(),
    writing_style: z.string().optional(),
    punctuation_style: z.string().optional(),
    influences: z.array(z.string()).default([]),
    strengths: z.array(z.string()).default([]),
    avoid: z.array(z.string()).default([]),
    temperature: z.number().min(0).max(2).default(0.8),
  })
  .passthrough();

export const characterSchema = baseSchema
  .extend({
    type: z.literal("character"),
    ...hiddenCanonFields,
    name: z.string().min(1),
    aliases: z.array(z.string()).default([]),
    former_names: z.array(z.string()).default([]),
    current_identity: z.string().optional(),
    identity_shifts: z.array(z.string()).default([]),
    identity_arc: z.string().optional(),
    role_tier: characterRoleTierSchema.default("supporting"),
    story_role: characterStoryRoleSchema.default("other"),
    speaking_style: z.string().optional(),
    background_summary: z.string().optional(),
    function_in_book: z.string().optional(),
    age: z.number().int().nonnegative().optional(),
    occupation: z.string().optional(),
    origin: z.string().optional(),
    first_impression: z.string().optional(),
    arc: z.string().optional(),
    internal_conflict: z.string().optional(),
    external_conflict: z.string().optional(),
    traits: z.array(z.string()).default([]),
    mannerisms: z.array(z.string()).default([]),
    desires: z.array(z.string()).default([]),
    fears: z.array(z.string()).default([]),
    relationships: z.array(z.string()).default([]),
    factions: z.array(z.string()).default([]),
    home_location: z.string().optional(),
    introduced_in: z.string().optional(),
    timeline_ages: z.record(z.string(), z.number().int().nonnegative()).default({}),
  })
  .passthrough();

export const itemSchema = baseSchema
  .extend({
    type: z.literal("item"),
    ...hiddenCanonFields,
    name: z.string().min(1),
    item_kind: z.string().optional(),
    appearance: z.string().optional(),
    purpose: z.string().optional(),
    function_in_book: z.string().optional(),
    significance: z.string().optional(),
    origin_story: z.string().optional(),
    powers: z.array(z.string()).default([]),
    limitations: z.array(z.string()).default([]),
    owner: z.string().optional(),
    introduced_in: z.string().optional(),
  })
  .passthrough();

export const locationSchema = baseSchema
  .extend({
    type: z.literal("location"),
    ...hiddenCanonFields,
    name: z.string().min(1),
    location_kind: z.string().optional(),
    region: z.string().optional(),
    atmosphere: z.string().optional(),
    function_in_book: z.string().optional(),
    landmarks: z.array(z.string()).default([]),
    risks: z.array(z.string()).default([]),
    factions_present: z.array(z.string()).default([]),
    based_on_real_place: z.boolean().default(false),
    timeline_ref: z.string().optional(),
  })
  .passthrough();

export const factionSchema = baseSchema
  .extend({
    type: z.literal("faction"),
    ...hiddenCanonFields,
    name: z.string().min(1),
    faction_kind: z.string().optional(),
    mission: z.string().optional(),
    ideology: z.string().optional(),
    function_in_book: z.string().optional(),
    public_image: z.string().optional(),
    hidden_agenda: z.string().optional(),
    leaders: z.array(z.string()).default([]),
    allies: z.array(z.string()).default([]),
    enemies: z.array(z.string()).default([]),
    methods: z.array(z.string()).default([]),
    base_location: z.string().optional(),
  })
  .passthrough();

export const secretSchema = baseSchema
  .extend({
    type: z.literal("secret"),
    ...hiddenCanonFields,
    title: z.string().min(1),
    secret_kind: z.string().optional(),
    function_in_book: z.string().optional(),
    stakes: z.string().optional(),
    protected_by: z.array(z.string()).default([]),
    false_beliefs: z.array(z.string()).default([]),
    reveal_strategy: z.string().optional(),
    holders: z.array(z.string()).default([]),
    timeline_ref: z.string().optional(),
  })
  .passthrough();

export const timelineEventSchema = baseSchema
  .extend({
    type: z.literal("timeline-event"),
    ...hiddenCanonFields,
    title: z.string().min(1),
    date: yamlDateStringSchema.optional(),
    participants: z.array(z.string()).default([]),
    significance: z.string().optional(),
    function_in_book: z.string().optional(),
    consequences: z.array(z.string()).default([]),
  })
  .passthrough();

export const assetSchema = baseSchema
  .extend({
    type: z.literal("asset"),
    subject: z.string().min(1),
    asset_kind: z.string().min(1).default("primary"),
    path: z.string().min(1),
    alt_text: z.string().optional(),
    caption: z.string().optional(),
    prompt_style_ref: z.string().optional(),
    orientation: imageOrientationSchema.default("portrait"),
    aspect_ratio: z.string().min(1).default("2:3"),
    provider: z.string().optional(),
    model: z.string().optional(),
  })
  .passthrough();

export const chapterSchema = z
  .object({
    type: z.literal("chapter"),
    id: z.string().min(1),
    number: z.number().int().positive(),
    title: z.string().min(1),
    ...pronunciationFields,
    summary: z.string().optional(),
    pov: z.array(z.string()).default([]),
    ghostwriter: z.string().min(1).optional(),
    narration_person: z.string().optional(),
    narration_tense: z.string().optional(),
    prose_mode: z.array(z.string()).default([]),
    timeline_ref: z.string().optional(),
    status: z.string().optional(),
    canon: canonSchema.default("draft"),
    tags: z.array(z.string()).default([]),
    /**
     * The freeze record (`chapterFreezeSchema`), written by the engine. Kept as it is whatever it holds: a record that cannot be read
     * is never an error and is never dropped by a tool that rewrites the file (the doctor warns, and the chapter counts as not frozen).
     */
    frozen: z.unknown().optional(),
  })
  .passthrough();

/** Who froze a chapter: the autopilot's director when it approved it, or the author by hand. */
export const chapterFreezeAuthorSchema = z.preprocess(
  (value) => (typeof value === "string" ? value.trim().toLowerCase() : value),
  z.enum(["autopilot", "author"]),
);

/** A fingerprint of a text in a freeze record: sixteen hexadecimal characters. */
const freezeDigestSchema = z.string().regex(/^[0-9a-f]{16}$/i);

/** A date, or a date and a time with its zone: the moments of ISO 8601 that read the same anywhere. */
const freezeMomentSchema = yamlDateStringSchema.refine(
  (value) => /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value) && !Number.isNaN(Date.parse(value)),
  { message: "Expected an ISO 8601 date and time." },
);

/**
 * `frozen` in a chapter's `chapter.md`: the chapter as it was when it was frozen (when the autopilot's director approved it, or when the
 * author froze it by hand). `digest` is the fingerprint of the body of chapter.md (its title heading excluded); `files` the fingerprint
 * of the text of every scene of the chapter, by the name of its file in the chapter's folder. A change of the text after that is noticed
 * by the engine, which asks the author whether to review it.
 */
export const chapterFreezeSchema = z
  .object({
    at: freezeMomentSchema,
    by: chapterFreezeAuthorSchema,
    digest: freezeDigestSchema,
    files: z.record(z.string().regex(/^\d{3}(?:-[^/]*)?\.md$/), freezeDigestSchema),
  })
  .passthrough();

export const chapterDraftSchema = z
  .object({
    type: z.literal("chapter-draft"),
    id: z.string().min(1),
    chapter: z.string().min(1),
    number: z.number().int().positive(),
    title: z.string().min(1),
    ...pronunciationFields,
    summary: z.string().optional(),
    pov: z.array(z.string()).default([]),
    ghostwriter: z.string().min(1).optional(),
    narration_person: z.string().optional(),
    narration_tense: z.string().optional(),
    prose_mode: z.array(z.string()).default([]),
    timeline_ref: z.string().optional(),
    status: z.string().optional(),
    canon: canonSchema.default("draft"),
    tags: z.array(z.string()).default([]),
  })
  .passthrough();

export const paragraphSchema = z
  .object({
    type: z.literal("paragraph"),
    id: z.string().min(1),
    chapter: z.string().min(1),
    number: z.number().int().positive(),
    title: z.string().min(1),
    ...pronunciationFields,
    summary: z.string().optional(),
    viewpoint: z.string().optional(),
    ghostwriter: z.string().min(1).optional(),
    tags: z.array(z.string()).default([]),
    canon: canonSchema.default("draft"),
  })
  .passthrough();

export const paragraphDraftSchema = z
  .object({
    type: z.literal("paragraph-draft"),
    id: z.string().min(1),
    paragraph: z.string().min(1),
    chapter: z.string().min(1),
    number: z.number().int().positive(),
    title: z.string().min(1),
    ...pronunciationFields,
    summary: z.string().optional(),
    viewpoint: z.string().optional(),
    ghostwriter: z.string().min(1).optional(),
    tags: z.array(z.string()).default([]),
    canon: canonSchema.default("draft"),
  })
  .passthrough();

export const researchNoteSchema = z
  .object({
    type: z.literal("research-note"),
    id: z.string().min(1),
    title: z.string().min(1),
    language: z.string().min(1),
    source_url: z.string().url(),
    retrieved_at: yamlDateStringSchema,
  })
  .passthrough();

/** Who wrote an outline entry last: the author (the entry binds the autopilot) or the autopilot (from its plan, until somebody changes it). */
export const outlineOriginSchema = z.enum(["author", "autopilot"]);

/** `outline/book.md`: the working title and the rough description of the book (the canonical title stays in `book.md`). */
export const outlineBookSchema = z
  .object({
    type: z.literal("outline"),
    id: z.literal("outline:book"),
    title: z.string().optional(),
    origin: outlineOriginSchema.default("author"),
    digest: z.string().optional(),
  })
  .passthrough();

/**
 * `outline/chapters/<NNN>.md`: one chapter of the outline. The number of the file's name is the chapter's; `digest` is the
 * fingerprint of what the autopilot wrote (only with `origin: autopilot`), so that an edit of the author is recognized.
 */
export const outlineChapterSchema = z
  .object({
    type: z.literal("outline-chapter"),
    id: z.string().min(1),
    number: z.number().int().positive(),
    title: z.string().optional(),
    ghostwriter: z.string().min(1).optional(),
    origin: outlineOriginSchema.default("author"),
    digest: z.string().optional(),
  })
  .passthrough();

export const personaSchema = z
  .object({
    type: z.literal("persona"),
    id: z.string().min(1),
    name: z.string().min(1),
    /** Short archetype label, e.g. "casual reader", "literary critic", "genre fan" */
    archetype: z.string().min(1),
    /** Age range or description, e.g. "30s", "teenager", "retired professional" */
    age_range: z.string().optional(),
    /** Reading habits and preferences */
    reading_habits: z.string().optional(),
    /** What this persona values most in a story */
    values: z.array(z.string()).default([]),
    /** What this persona dislikes or finds off-putting */
    dislikes: z.array(z.string()).default([]),
    /** How this persona rates prose: focus areas when evaluating beauty */
    beauty_focus: z.array(z.string()).default([]),
    /** How this persona rates readability: focus areas when evaluating clarity */
    readability_focus: z.array(z.string()).default([]),
    /** Emotional triggers — what moves this persona */
    emotional_triggers: z.array(z.string()).default([]),
    /** Tolerance for complexity (1 = very low, 5 = very high) */
    complexity_tolerance: z.number().int().min(1).max(5).default(3),
    /** Tolerance for slow pacing (1 = very low, 5 = very high) */
    pacing_tolerance: z.number().int().min(1).max(5).default(3),
    /** Whether this is a built-in default persona */
    builtin: z.boolean().default(false),
    tags: z.array(z.string()).default([]),
  })
  .passthrough();

export const entitySchemaMap = {
  character: characterSchema,
  item: itemSchema,
  location: locationSchema,
  faction: factionSchema,
  secret: secretSchema,
  "timeline-event": timelineEventSchema,
} as const;

export const entityTypeSchema = z.enum(ENTITY_TYPES);

export const anyKnownSchema = z.discriminatedUnion("type", [
  bookSchema,
  plotSchema,
  contextSchema,
  noteSchema,
  guidelineSchema,
  ghostwriterSchema,
  characterSchema,
  itemSchema,
  locationSchema,
  factionSchema,
  secretSchema,
  timelineEventSchema,
  assetSchema,
  chapterSchema,
  chapterDraftSchema,
  paragraphSchema,
  paragraphDraftSchema,
  researchNoteSchema,
]);

export type BookFrontmatter = z.infer<typeof bookSchema>;
export type PlotFrontmatter = z.infer<typeof plotSchema>;
export type ContextFrontmatter = z.infer<typeof contextSchema>;
export type WorkItemEntryFrontmatter = z.infer<typeof workItemEntrySchema>;
export type NoteFrontmatter = z.infer<typeof noteSchema>;
export type GuidelineFrontmatter = z.infer<typeof guidelineSchema>;
export type GhostwriterFrontmatter = z.infer<typeof ghostwriterSchema>;
export type CharacterFrontmatter = z.infer<typeof characterSchema>;
export type ItemFrontmatter = z.infer<typeof itemSchema>;
export type LocationFrontmatter = z.infer<typeof locationSchema>;
export type FactionFrontmatter = z.infer<typeof factionSchema>;
export type SecretFrontmatter = z.infer<typeof secretSchema>;
export type TimelineEventFrontmatter = z.infer<typeof timelineEventSchema>;
export type AssetFrontmatter = z.infer<typeof assetSchema>;
export type ChapterFrontmatter = z.infer<typeof chapterSchema>;
export type ChapterFreezeRecord = z.infer<typeof chapterFreezeSchema>;
export type ChapterDraftFrontmatter = z.infer<typeof chapterDraftSchema>;
export type ParagraphFrontmatter = z.infer<typeof paragraphSchema>;
export type ParagraphDraftFrontmatter = z.infer<typeof paragraphDraftSchema>;
export type ResearchNoteFrontmatter = z.infer<typeof researchNoteSchema>;
export type OutlineBookFrontmatter = z.infer<typeof outlineBookSchema>;
export type OutlineChapterFrontmatter = z.infer<typeof outlineChapterSchema>;
export type PersonaFrontmatter = z.infer<typeof personaSchema>;
export type EntityType = z.infer<typeof entityTypeSchema>;

// ─── Script schema ────────────────────────────────────────────────────────────

export const scriptSchema = z
  .object({
    type: z.literal("script"),
    id: z.string().min(1),
    chapter: z.string().min(1),
    paragraph: z.string().min(1),
    number: z.number().int().positive(),
    title: z.string().min(1),
    /** Where the scene takes place — free text, maps to a location canon slug when possible */
    location: z.string().optional(),
    ghostwriter: z.string().min(1).optional(),
    secret_refs: z.array(z.string()).default([]),
    character_refs: z.array(z.string()).default([]),
    location_refs: z.array(z.string()).default([]),
    item_refs: z.array(z.string()).default([]),
    faction_refs: z.array(z.string()).default([]),
    timeline_refs: z.array(z.string()).default([]),
    reveal_policy: z.record(z.string(), z.string()).default({}),
    tags: z.array(z.string()).default([]),
    /** The stable uid of the scene and of its chapter (`sc-…`, `ch-…`): the script follows its scene by uid, by its path otherwise. */
    scene_uid: z.string().min(1).optional(),
    chapter_uid: z.string().min(1).optional(),
  })
  .passthrough();

export type ScriptFrontmatter = z.infer<typeof scriptSchema>;
