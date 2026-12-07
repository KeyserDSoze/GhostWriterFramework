import { Suspense, lazy, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookMarked, Loader2 } from "lucide-react";
import { BIBLE_THEMES_FILE, BIBLE_WORLD_FILE, findingText, serializeBibleThemes, serializeBibleWorld, type AutopilotState, type DesignFinding, type OutlineChapterEntry } from "narrarium-engine";
import "@/i18n/design";
import "@/i18n/bibleStudio";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Button } from "@/components/ui/button";
import { ChecksSection } from "@/components/outline/bible/ChecksSection";
import { DecisionsSection } from "@/components/outline/bible/DecisionsSection";
import { GuidelinesSection } from "@/components/outline/bible/GuidelinesSection";
import { TimelineSection } from "@/components/outline/bible/TimelineSection";
import { BibleAccordion, BibleChangedNotice, BibleDisclosure, BibleSaveProvider, FindingIcon, SaveRow, useBibleSave, useBibleSaveRegistry, useFollowingForm, useRegisterBibleSave } from "@/components/outline/bible/bibleParts";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BibleOverview, type ConstitutionGlance } from "@/components/outline/bible/BibleOverview";
import { useBibleFiles } from "@/components/outline/bible/useBibleFiles";
import { planningHref } from "@/autopilot/pageRoute";
import { BIBLE_ANCHORS, bibleSummary, canonHref, composeBible, type BibleAccordionKey, type BibleCanonEntry, type BibleData, type BibleSecret, type BibleSection } from "@/outline/bibleModel";
import { composeConstitution, sectionLabel } from "@/outline/constitutionModel";
import { scrollBehavior } from "@/lib/motion";
import type { OutlineSource } from "@/outline/outlineSource";
import type { BookEntry } from "@/types/settings";
import { cn } from "@/lib/utils";

const DesignTable = lazy(() => import("@/components/outline/bible/DesignTable"));
const ConstitutionSection = lazy(() => import("@/components/outline/bible/ConstitutionSection").then((module) => ({ default: module.ConstitutionSection })));
const SagaCanonSection = lazy(() => import("@/components/outline/bible/SagaCanonSection").then((module) => ({ default: module.SagaCanonSection })));
const ThreadsNetworkSection = lazy(() => import("@/components/network/ThreadsNetworkSection").then((module) => ({ default: module.ThreadsNetworkSection })));

export interface BibleTabProps {
  bookId: string;
  /** The book and its branch: the spoiler check reads the written chapters when the author asks. */
  book?: BookEntry;
  branch?: string;
  source: OutlineSource | null;
  entries: readonly OutlineChapterEntry[];
  state: AutopilotState | null;
  refreshKey: string;
  /** Show an entry of the Synopsis (its tab, the entry in view), or the Synopsis itself. */
  onShowEntry: (number: number) => void;
  onShowSynopsis: () => void;
  /** Exposes dirty/save state to the Synopsis page, for one global Save and navigation guard. */
  onSaveState?: (state: { dirty: boolean; save: () => Promise<boolean> } | null) => void;
}

const SECTION_IDS = { constitution: "bible-constitution", decisions: "bible-decisions", shape: "bible-shape", canon: "bible-canon", secrets: "bible-secrets", threads: "bible-threads", timeline: "bible-timeline", guidelines: "bible-guidelines", checks: "bible-checks" } as const satisfies Record<BibleAccordionKey, string>;

/**
 * The Bible: what the book has agreed. It opens on an overview (the figures, the Constitution in a few lines, the next thing to do) and on one line for each part; a part opens on demand, and a link to its anchor
 * (`#bible-decisions`) opens it. The themes, the tone, the rules of the world, the decisions and the guidelines are edited here (`bible/`, `guidelines/`); every entry of the canon opens its page; the findings of the
 * checks point to their chapter.
 */
export function BibleTab({ bookId, book, branch = "main", source, entries, state, refreshKey, onShowEntry, onShowSynopsis, onSaveState }: BibleTabProps) {
  const { t, i18n } = useTranslation();
  const { files, failure, reload } = useBibleFiles(source, refreshKey);
  const navigate = useNavigate();
  const location = useLocation();
  const saves = useBibleSaveRegistry();
  const data = useMemo(() => (files ? composeBible({ files, entries, state }) : null), [files, entries, state]);
  const constitution = useMemo(() => (files ? composeConstitution(files) : null), [files]);
  const language = i18n.resolvedLanguage ?? i18n.language;
  const names = useMemo(() => new Map((data?.canon.characters ?? []).flatMap((entry) => [[`character:${entry.slug}`, entry.name], [entry.slug, entry.name]] as const)), [data]);
  const nameOf = (value: string) => names.get(value) ?? value.replace(/^character:/, "");
  const shownChapters = useMemo(() => new Set(entries.map((entry) => entry.number)), [entries]);
  const fileMap = useMemo(() => new Map((files ?? []).map((file) => [file.path, file])), [files]);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [target, setTarget] = useState<{ anchor: string; key: string } | null>(null);
  const summary = useMemo(() => (data && constitution ? bibleSummary(data, { binding: constitution.counts.binding, proposals: constitution.counts.proposals, readable: constitution.vision.readable }) : null), [data, constitution]);
  const glance = useMemo<ConstitutionGlance>(() => {
    const binding = (constitution?.parts ?? []).flatMap((part) => part.items.filter((item) => item.binding).map((item) => ({ id: item.id, label: sectionLabel(part.section, language), text: item.text })));
    return { lines: binding.slice(0, 3), binding: binding.length };
  }, [constitution, language]);
  useEffect(() => {
    onSaveState?.({ dirty: saves.dirty, save: saves.saveAll });
    return () => onSaveState?.(null);
  }, [onSaveState, saves.dirty, saves.saveAll]);

  // A link to an anchor of the Bible opens what holds it; the anchor is brought into view once it is drawn.
  const ready = data !== null;
  useEffect(() => {
    const anchor = location.hash.slice(1);
    const chain = BIBLE_ANCHORS[anchor];
    if (!chain) return;
    setOpen((current) => (chain.every((id) => current.has(id)) ? current : new Set([...current, ...chain])));
    setTarget({ anchor, key: location.key });
  }, [location.hash, location.key]);
  useEffect(() => {
    if (!target || !ready) return;
    const element = document.getElementById(target.anchor);
    if (!element) return;
    element.scrollIntoView?.({ block: "start", behavior: scrollBehavior() });
    if (element.matches("[data-bible-accordion], [data-bible-disclosure]")) element.querySelector<HTMLElement>("button[aria-expanded]")?.focus({ preventScroll: true });
    setTarget(null);
  }, [target, ready]);
  const isOpen = (id: string) => open.has(id);
  const toggle = (id: string) => setOpen((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const openSection = (key: BibleAccordionKey) => navigate({ hash: `#${SECTION_IDS[key]}` }, { replace: true, preventScrollReset: true });

  if (failure === "folder") return <Alert><AlertDescription>{t("design.bible.noFolder")}</AlertDescription></Alert>;
  if (failure === "read" && !data) return <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3">{t("design.bible.failed")}<Button size="sm" variant="outline" className="[@media(pointer:coarse)]:min-h-11" onClick={reload}>{t("common.retry")}</Button></AlertDescription></Alert>;
  if (!data || !summary) return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("design.bible.loading")}</p>;

  const secretFindings = (slug: string) => data.findings.filter((finding) => finding.secret?.slug === slug);
  const part = (id: string, key: BibleAccordionKey, title: string, line: ReactNode, children: ReactNode, attention = false) => (
    <BibleAccordion id={id} title={title} summary={line} readBy={t(`design.bible.readBy.${key}`)} open={isOpen(id)} onToggle={() => toggle(id)} dirty={saves.dirtySections.has(id)} attention={attention}>{children}</BibleAccordion>
  );
  const count = (key: string, number: number) => t(`design.bible.summary.${key}`, { count: number });
  const join = (...items: Array<string | false | null | undefined>) => items.filter(Boolean).join(" · ");
  const sub = (key: BibleAccordionKey) => t(`design.bible.sections.${key}`);

  return (
    <BibleSaveProvider value={saves.value}>
    <div data-bible className="flex flex-col gap-4">
      <header className="space-y-2">
        <h2 className="flex items-center gap-2 text-xl font-semibold"><BookMarked className="h-5 w-5 text-primary" aria-hidden="true" />{t("design.bible.title")}</h2>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("design.bible.intro")}</p>
        {failure === "read" && <Alert variant="destructive"><AlertDescription>{t("design.bible.staleFailed")}</AlertDescription></Alert>}
        {data.fileProblems.length > 0 && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>
              <p className="font-medium">{t("design.bible.unreadableTitle")}</p>
              <ul className="mt-1 list-disc pl-5 text-sm">{data.fileProblems.map((problem) => <li key={problem.path}><code className="break-all">{problem.path}</code>: {problem.message}</li>)}</ul>
            </AlertDescription>
          </Alert>
        )}
      </header>

      <BibleOverview summary={summary} glance={glance} onOpen={openSection} />

      {part(SECTION_IDS.constitution, "constitution", sub("constitution"),
        !summary.constitution.readable ? t("design.bible.summary.unreadable") : summary.constitution.binding + summary.constitution.proposals === 0 ? t("design.bible.summary.constitutionEmpty") : join(count("binding", summary.constitution.binding), summary.constitution.proposals > 0 && count("proposals", summary.constitution.proposals)),
        <>
          <Suspense fallback={<Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />}>
            <ConstitutionSection source={source} refreshKey={refreshKey} language={language} onSaved={reload} />
          </Suspense>
          {/* A volume of a saga: the canon it inherits, with where it lives (nothing for a book without a saga). */}
          {book && branch && (
            <Suspense fallback={null}>
              <SagaCanonSection book={book} branch={branch} refreshKey={refreshKey} language={language} />
            </Suspense>
          )}
        </>, summary.constitution.proposals > 0)}

      {part(SECTION_IDS.decisions, "decisions", sub("decisions"),
        summary.decisions.total + summary.decisions.questions === 0 ? t("design.bible.summary.decisionsEmpty") : join(count("decisions", summary.decisions.total) + (summary.decisions.total > 0 ? `, ${count("lockedOf", summary.decisions.locked)}` : ""), count("questions", summary.decisions.questions)),
        <DecisionsSection data={data} source={source} onSaved={reload} />, summary.decisions.questions > 0)}

      {part(SECTION_IDS.shape, "shape", sub("shape"),
        summary.shape.themes + summary.shape.rules === 0 && !summary.shape.tone && !summary.shape.audience ? t("design.bible.summary.shapeEmpty") : join(count("themes", summary.shape.themes), summary.shape.tone ? t("design.bible.summary.toneSet") : t("design.bible.summary.toneUnset"), count("rules", summary.shape.rules)),
        <>
          <div id="bible-themes" className="scroll-mt-20 space-y-2">
            <h4 className="text-sm font-semibold">{t("design.bible.sections.themes")}</h4>
            <ThemesEditor data={data} source={source} onSaved={reload} />
          </div>
          <div id="bible-world" className="scroll-mt-20 space-y-2 border-t pt-4">
            <h4 className="text-sm font-semibold">{t("design.bible.sections.world")}</h4>
            <WorldEditor data={data} source={source} onSaved={reload} />
          </div>
          <BibleDisclosure id="bible-premise" title={t("design.bible.sections.premise")} hint={t("design.bible.premise.hint")} open={isOpen("bible-premise")} onToggle={() => toggle("bible-premise")}>
            <div className="grid gap-4 md:grid-cols-2">
              <TextBlock title={t("design.bible.premise.storyDesign")} text={data.storyDesign} />
              <TextBlock title={t("design.bible.premise.context")} text={data.context} />
            </div>
            <p className="text-sm text-muted-foreground">{t("design.bible.premise.description")} <button type="button" className="inline-flex min-h-6 items-center underline underline-offset-4 [@media(pointer:coarse)]:min-h-11" onClick={onShowSynopsis}>{t("design.bible.premise.editDescription")}</button></p>
          </BibleDisclosure>
        </>)}

      {part(SECTION_IDS.canon, "canon", sub("canon"),
        summary.canon.characters + summary.canon.places + summary.canon.factions + summary.canon.items === 0 ? t("design.bible.summary.canonEmpty") : join(...(["characters", "places", "factions", "items"] as const).filter((key) => summary.canon[key] > 0).map((key) => count(key, summary.canon[key]))),
        <div className="space-y-5">
          {(["cast", "places", "factions", "items"] as const).map((key) => {
            const section: BibleSection = key === "cast" ? "characters" : key === "places" ? "locations" : key;
            return (
              <div key={key} id={`bible-${key}`} className="scroll-mt-20 space-y-2">
                <h4 className="text-sm font-semibold">{t(`design.bible.sections.${key}`)}</h4>
                <CanonList bookId={bookId} entries={data.canon[section]} empty={t(`design.bible.empty.${key}`)} />
              </div>
            );
          })}
        </div>)}

      {part(SECTION_IDS.secrets, "secrets", sub("secrets"),
        summary.secrets.total === 0 ? t("design.bible.summary.secretsEmpty") : join(count("secrets", summary.secrets.total), summary.secrets.unplaced > 0 && count("unplaced", summary.secrets.unplaced)),
        data.secrets.length === 0
          ? <p className="text-sm text-muted-foreground">{t("design.bible.empty.secrets")}</p>
          : <ul className="space-y-3">{data.secrets.map((secret) => <li key={secret.path}><SecretCard bookId={bookId} secret={secret} nameOf={nameOf} findings={secretFindings(secret.slug)} language={language} /></li>)}</ul>, summary.secrets.unplaced > 0)}

      {part(SECTION_IDS.threads, "threads", sub("threads"),
        summary.threads === 0 ? t("design.bible.summary.threadsEmpty") : count("threads", summary.threads),
        /* The threads with all their points, a new thread, the editor of a thread and its points, and the way to the whole network. */
        book && branch && (
          <Suspense fallback={null}>
            <ThreadsNetworkSection book={book} branch={branch} refreshKey={refreshKey} onWritten={reload} onOpenNetwork={() => navigate(planningHref(bookId, "network"))} />
          </Suspense>
        ))}

      {part(SECTION_IDS.timeline, "timeline", sub("timeline"),
        summary.timeline.events === 0 ? t("design.bible.summary.timelineEmpty") : join(count("events", summary.timeline.events), summary.timeline.warnings > 0 && count("warnings", summary.timeline.warnings)),
        <TimelineSection data={data} language={language} shownChapters={shownChapters} onShowEntry={onShowEntry} />, summary.timeline.warnings > 0)}

      {part(SECTION_IDS.guidelines, "guidelines", sub("guidelines"),
        summary.guidelines === 0 ? t("design.bible.summary.guidelinesEmpty") : count("guidelines", summary.guidelines),
        <GuidelinesSection data={data} files={fileMap} source={source} onSaved={reload} />)}

      {part(SECTION_IDS.checks, "checks", sub("checks"),
        summary.checks.warnings + summary.checks.info === 0 ? t("design.bible.summary.checksNone") : join(summary.checks.warnings > 0 && count("warnings", summary.checks.warnings), summary.checks.info > 0 && count("info", summary.checks.info)),
        <ChecksSection findings={data.findings} language={language} shownChapters={shownChapters} onShowEntry={onShowEntry} book={book} branch={branch} state={state} isOpen={isOpen} onToggle={toggle}
          table={<Suspense fallback={null}><DesignTable entries={entries} findings={data.findings} onShowEntry={onShowEntry} /></Suspense>} />, summary.checks.warnings > 0)}
    </div>
    </BibleSaveProvider>
  );
}

/** A text of the book as lines to read: its title (its first `#` heading, before or after the logline the concept puts first) and the marks of the headings and of the quotes are left out. */
function plainText(text: string): string {
  const lines = text.trim().split("\n");
  const title = lines.findIndex((line) => /^#\s/.test(line));
  return lines.filter((_, index) => index !== title).map((line) => line.replace(/^#{1,6}\s+/, "").replace(/^>\s?/, "")).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function TextBlock({ title, text }: { title: string; text: string }) {
  const { t } = useTranslation();
  const plain = plainText(text);
  return (
    <div className="space-y-1">
      <h4 className="text-sm font-semibold">{title}</h4>
      {plain ? <p className="line-clamp-[12] whitespace-pre-line text-sm text-muted-foreground">{plain}</p> : <p className="text-sm italic text-muted-foreground">{t("design.bible.premise.none")}</p>}
    </div>
  );
}

const CANON_SHOWN = 6;

function CanonList({ bookId, entries, empty }: { bookId: string; entries: readonly BibleCanonEntry[]; empty: string }) {
  const { t } = useTranslation();
  const id = useId();
  const [all, setAll] = useState(false);
  if (!entries.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const shown = all ? entries : entries.slice(0, CANON_SHOWN);
  return (
    <>
      <ul id={id} className="grid gap-3 md:grid-cols-2">
        {shown.map((entry) => (
          <li key={entry.path} data-bible-entry={entry.path} className="space-y-1.5 rounded-xl border p-3">
            <Link to={canonHref(bookId, entry.path)} aria-label={t("design.bible.open", { name: entry.name })} className="inline-flex min-h-6 items-center font-medium underline-offset-4 hover:underline [@media(pointer:coarse)]:min-h-11">{entry.name}</Link>
            {entry.summary && <p className="line-clamp-3 text-sm text-muted-foreground">{entry.summary}</p>}
            {entry.facts.length > 0 && (
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-xs">
                {entry.facts.map((fact) => (
                  <div key={fact.key} className="contents">
                    <dt className="font-medium text-foreground">{t(`design.bible.fields.${fact.key}`)}</dt>
                    <dd className="text-muted-foreground">{fact.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
        ))}
      </ul>
      {entries.length > CANON_SHOWN && (
        <Button type="button" size="sm" variant="outline" aria-expanded={all} aria-controls={id} className="[@media(pointer:coarse)]:min-h-11" onClick={() => setAll(!all)}>
          {all ? t("design.bible.canonFewer", { count: CANON_SHOWN }) : t("design.bible.canonMore", { count: entries.length - CANON_SHOWN })}
        </Button>
      )}
    </>
  );
}

function SecretCard({ bookId, secret, nameOf, findings, language }: { bookId: string; secret: BibleSecret; nameOf: (value: string) => string; findings: DesignFinding[]; language: string }) {
  const { t } = useTranslation();
  const notes = (title: string, items: ReadonlyArray<{ chapter: number; note: string }>) => items.length > 0 && (
    <div>
      <dt className="font-medium text-foreground">{title}</dt>
      <dd><ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">{items.map((item, index) => <li key={index}><span className="font-medium">{t("design.bible.secret.chapter", { number: item.chapter })}</span>: {item.note}</li>)}</ul></dd>
    </div>
  );
  return (
    <article data-bible-secret={secret.slug} aria-labelledby={`secret-${secret.slug}`} className="space-y-2 rounded-xl border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 id={`secret-${secret.slug}`} className="font-medium"><Link to={canonHref(bookId, secret.path)} className="inline-flex min-h-6 items-center underline-offset-4 hover:underline [@media(pointer:coarse)]:min-h-11">{secret.title}</Link></h4>
        <span data-secret-reveal className={cn("text-xs font-medium", secret.revealChapter ? "text-foreground" : "text-amber-800 dark:text-amber-300")}>
          {secret.revealChapter ? t(secret.planned ? "design.bible.secret.planned" : "design.bible.secret.reveal", { number: secret.revealChapter }) : t("design.bible.secret.unplaced")}
        </span>
      </div>
      <dl className="space-y-1.5 text-sm">
        {secret.truth && <div><dt className="font-medium text-foreground">{t("design.bible.secret.truth")}</dt><dd className="text-muted-foreground">{secret.truth}</dd></div>}
        {secret.holders.length > 0 && <div><dt className="font-medium text-foreground">{t("design.bible.secret.holders")}</dt><dd className="text-muted-foreground">{secret.holders.map(nameOf).join(", ")}</dd></div>}
        {secret.ledger.learnedBy.length > 0 && <div><dt className="font-medium text-foreground">{t("design.bible.secret.learnedBy")}</dt><dd className="text-muted-foreground">{secret.ledger.learnedBy.map((item) => t("design.bible.secret.learned", { name: nameOf(item.character), number: item.chapter })).join("; ")}</dd></div>}
        {notes(t("design.bible.secret.readerKnows"), secret.ledger.readerKnows)}
        {notes(t("design.bible.secret.clues"), secret.ledger.clues)}
        {notes(t("design.bible.secret.redHerrings"), secret.ledger.redHerrings)}
        {secret.ledger.consequences.length > 0 && <div><dt className="font-medium text-foreground">{t("design.bible.secret.consequences")}</dt><dd><ul className="list-disc pl-5 text-muted-foreground">{secret.ledger.consequences.map((line, index) => <li key={index}>{line}</li>)}</ul></dd></div>}
        {secret.knownFrom && secret.knownFrom !== secret.revealChapter && <div><dd className="text-xs text-muted-foreground">{t("design.bible.secret.knownFrom", { number: secret.knownFrom })}</dd></div>}
      </dl>
      {findings.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-2">
          <p className="text-xs font-semibold">{t("design.bible.secret.findings")}</p>
          <ul className="space-y-1 text-xs">{findings.map((finding, index) => <li key={index} className="flex items-start gap-1.5"><FindingIcon finding={finding} />{findingText(finding, language)}</li>)}</ul>
        </div>
      )}
    </article>
  );
}

const linesOf = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

function ThemesEditor({ data, source, onSaved }: { data: BibleData; source: OutlineSource | null; onSaved: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  const initial = { themes: data.themes.themes.join("\n"), tone: data.themes.tone, audience: data.themes.audience };
  const [form, setForm, baseHash, reset] = useFollowingForm(initial, data.themesFile?.hash ?? null);
  const { busy, message, saveRendered } = useBibleSave(source, onSaved);
  const changed = form.themes !== initial.themes || form.tone !== initial.tone || form.audience !== initial.audience;
  const saveAll = () => saveRendered(BIBLE_THEMES_FILE, () => serializeBibleThemes({ themes: linesOf(form.themes), tone: form.tone, audience: form.audience }, data.themesFile?.content), baseHash, "themes and tone");
  useRegisterBibleSave(`${BIBLE_THEMES_FILE}:${id}`, changed, saveAll);
  return (
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void saveAll(); }}>
      <BibleChangedNotice changed={changed && baseHash !== (data.themesFile?.hash ?? null)} onReload={reset} />
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${id}-themes`} className="text-xs font-medium">{t("design.bible.themes.themes")}</Label>
          <AutoTextarea id={`${id}-themes`} aria-describedby={`${id}-themes-hint`} value={form.themes} minRows={3} maxHeight={260} disabled={busy} onChange={(event) => setForm({ ...form, themes: event.target.value })} className="text-sm" />
          <p id={`${id}-themes-hint`} className="text-xs text-muted-foreground">{t("design.bible.themes.themesHint")}</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-tone`} className="text-xs font-medium">{t("design.bible.themes.tone")}</Label>
          <Input id={`${id}-tone`} value={form.tone} disabled={busy} onChange={(event) => setForm({ ...form, tone: event.target.value })} className="h-9 [@media(pointer:coarse)]:h-11" />
        </div>
        <div className="space-y-1 md:col-span-2">
          <Label htmlFor={`${id}-audience`} className="text-xs font-medium">{t("bibleStudio.themes.audience")}</Label>
          <Input id={`${id}-audience`} aria-describedby={`${id}-audience-hint`} value={form.audience} disabled={busy} onChange={(event) => setForm({ ...form, audience: event.target.value })} className="h-9 [@media(pointer:coarse)]:h-11" />
          <p id={`${id}-audience-hint`} className="text-xs text-muted-foreground">{t("bibleStudio.themes.audienceHint")}</p>
        </div>
      </div>
      <SaveRow busy={busy} disabled={!changed} label={t("design.bible.themes.save")} message={message} />
    </form>
  );
}

function WorldEditor({ data, source, onSaved }: { data: BibleData; source: OutlineSource | null; onSaved: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  const initial = data.world.rules.join("\n");
  const [rules, setRules, baseHash, reset] = useFollowingForm(initial, data.worldFile?.hash ?? null);
  const { busy, message, saveRendered } = useBibleSave(source, onSaved);
  const saveAll = () => saveRendered(BIBLE_WORLD_FILE, () => serializeBibleWorld({ rules: linesOf(rules) }, data.worldFile?.content), baseHash, "rules of the world");
  useRegisterBibleSave(`${BIBLE_WORLD_FILE}:${id}`, rules !== initial, saveAll);
  return (
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void saveAll(); }}>
      <BibleChangedNotice changed={rules !== initial && baseHash !== (data.worldFile?.hash ?? null)} onReload={reset} />
      <div className="space-y-1">
        <Label htmlFor={`${id}-rules`} className="text-xs font-medium">{t("design.bible.world.rules")}</Label>
        <AutoTextarea id={`${id}-rules`} aria-describedby={`${id}-rules-hint`} value={rules} minRows={3} maxHeight={320} disabled={busy} onChange={(event) => setRules(event.target.value)} className="text-sm" />
        <p id={`${id}-rules-hint`} className="text-xs text-muted-foreground">{t("design.bible.world.rulesHint")}</p>
      </div>
      <SaveRow busy={busy} disabled={rules === initial} label={t("design.bible.world.save")} message={message} />
    </form>
  );
}
