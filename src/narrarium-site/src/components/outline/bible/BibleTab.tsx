import { Suspense, lazy, useEffect, useId, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookMarked, Loader2 } from "lucide-react";
import { BIBLE_THEMES_FILE, BIBLE_WORLD_FILE, findingText, serverSupportsDecisions, serializeBibleThemes, serializeBibleWorld, type AutopilotState, type DesignFinding, type OutlineChapterEntry } from "narrarium-engine";
import "@/i18n/design";
import "@/i18n/bibleStudio";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Button } from "@/components/ui/button";
import { ChecksSection } from "@/components/outline/bible/ChecksSection";
import { DecisionsSection } from "@/components/outline/bible/DecisionsSection";
import { GuidelinesSection } from "@/components/outline/bible/GuidelinesSection";
import { ThreadsSection } from "@/components/outline/bible/ThreadsSection";
import { TimelineSection } from "@/components/outline/bible/TimelineSection";
import { BibleChangedNotice, BibleSaveProvider, FindingIcon, SaveRow, Section, useBibleSave, useBibleSaveRegistry, useFollowingForm, useRegisterBibleSave } from "@/components/outline/bible/bibleParts";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBibleFiles } from "@/components/outline/bible/useBibleFiles";
import { useAutopilotStore } from "@/autopilot/store";
import { planningHref } from "@/autopilot/pageRoute";
import { canonHref, composeBible, type BibleCanonEntry, type BibleData, type BibleSecret, type BibleSection } from "@/outline/bibleModel";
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

const SECTION_IDS = { constitution: "bible-constitution", premise: "bible-premise", themes: "bible-themes", decisions: "bible-decisions", world: "bible-world", cast: "bible-cast", places: "bible-places", factions: "bible-factions", items: "bible-items", secrets: "bible-secrets", threads: "bible-threads", timeline: "bible-timeline", table: "bible-table", guidelines: "bible-guidelines", checks: "bible-checks" } as const;

/**
 * The Bible: the parts of the book that make its story, composed from its own files and read again when the autopilot or a sync changes them. The themes, the
 * tone and the rules of the world are edited here (`bible/`); every entry of the canon opens its page; the findings of the checks of the design point to their
 * chapter.
 */
export function BibleTab({ bookId, book, branch = "main", source, entries, state, refreshKey, onShowEntry, onShowSynopsis, onSaveState }: BibleTabProps) {
  const { t, i18n } = useTranslation();
  const { files, failure, reload } = useBibleFiles(source, refreshKey);
  const navigate = useNavigate();
  const saves = useBibleSaveRegistry();
  const data = useMemo(() => (files ? composeBible({ files, entries, state }) : null), [files, entries, state]);
  const language = i18n.resolvedLanguage ?? i18n.language;
  const names = useMemo(() => new Map((data?.canon.characters ?? []).flatMap((entry) => [[`character:${entry.slug}`, entry.name], [entry.slug, entry.name]] as const)), [data]);
  const nameOf = (value: string) => names.get(value) ?? value.replace(/^character:/, "");
  // The autopilot of this book runs on the owner's server: a server that does not announce the decisions would write the book without knowing a lock.
  const serverInfo = useAutopilotStore((store) => store.server.info);
  const serverWithoutDecisions = book?.autopilotHost === "server" && serverInfo !== null && !serverSupportsDecisions(serverInfo);
  const shownChapters = useMemo(() => new Set(entries.map((entry) => entry.number)), [entries]);
  const fileMap = useMemo(() => new Map((files ?? []).map((file) => [file.path, file])), [files]);
  useEffect(() => {
    onSaveState?.({ dirty: saves.dirty, save: saves.saveAll });
    return () => onSaveState?.(null);
  }, [onSaveState, saves.dirty, saves.saveAll]);

  if (failure === "folder") return <Alert><AlertDescription>{t("design.bible.noFolder")}</AlertDescription></Alert>;
  if (failure === "read" && !data) return <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3">{t("design.bible.failed")}<Button size="sm" variant="outline" onClick={reload}>{t("common.retry")}</Button></AlertDescription></Alert>;
  if (!data) return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("design.bible.loading")}</p>;

  const secretFindings = (slug: string) => data.findings.filter((finding) => finding.secret?.slug === slug);

  return (
    <BibleSaveProvider value={saves.value}>
    <div data-bible className="flex flex-col gap-5">
      <header className="space-y-2">
        <h2 className="flex items-center gap-2 text-xl font-semibold"><BookMarked className="h-5 w-5 text-primary" aria-hidden="true" />{t("design.bible.title")}</h2>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("design.bible.intro")}</p>
        <nav aria-label={t("design.bible.nav")}>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
            {(Object.keys(SECTION_IDS) as Array<keyof typeof SECTION_IDS>).map((key) => (
              <li key={key}><a href={`#${SECTION_IDS[key]}`} className="inline-flex min-h-6 items-center underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t(`design.bible.sections.${key}`)}</a></li>
            ))}
          </ul>
        </nav>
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

      <Section id={SECTION_IDS.constitution} title={t("design.bible.sections.constitution")}>
        <Suspense fallback={<Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}>
          <ConstitutionSection source={source} refreshKey={refreshKey} language={language} onSaved={reload} />
        </Suspense>
        {/* A volume of a saga: the canon it inherits, with where it lives (nothing for a book without a saga). */}
        {book && branch && (
          <Suspense fallback={null}>
            <SagaCanonSection book={book} branch={branch} refreshKey={refreshKey} language={language} />
          </Suspense>
        )}
      </Section>

      <Section id={SECTION_IDS.premise} title={t("design.bible.sections.premise")}>
        <div className="grid gap-4 md:grid-cols-2">
          <TextBlock title={t("design.bible.premise.storyDesign")} text={data.storyDesign} />
          <TextBlock title={t("design.bible.premise.context")} text={data.context} />
        </div>
        <p className="text-xs text-muted-foreground">{t("design.bible.premise.description")} <button type="button" className="inline-flex min-h-6 items-center underline underline-offset-4" onClick={onShowSynopsis}>{t("design.bible.premise.editDescription")}</button></p>
      </Section>

      <Section id={SECTION_IDS.themes} title={t("design.bible.sections.themes")}>
        <ThemesEditor data={data} source={source} onSaved={reload} />
      </Section>

      <Section id={SECTION_IDS.decisions} title={t("design.bible.sections.decisions")}>
        <DecisionsSection data={data} source={source} onSaved={reload} serverWithoutDecisions={serverWithoutDecisions} />
      </Section>

      <Section id={SECTION_IDS.world} title={t("design.bible.sections.world")}>
        <WorldEditor data={data} source={source} onSaved={reload} />
      </Section>

      {(["cast", "places", "factions", "items"] as const).map((key) => {
        const section: BibleSection = key === "cast" ? "characters" : key === "places" ? "locations" : key;
        return (
          <Section key={key} id={SECTION_IDS[key]} title={t(`design.bible.sections.${key}`)}>
            <CanonList bookId={bookId} entries={data.canon[section]} empty={t(`design.bible.empty.${key}`)} />
          </Section>
        );
      })}

      <Section id={SECTION_IDS.secrets} title={t("design.bible.sections.secrets")}>
        {data.secrets.length === 0
          ? <p className="text-sm text-muted-foreground">{t("design.bible.empty.secrets")}</p>
          : <ul className="space-y-3">{data.secrets.map((secret) => <li key={secret.path}><SecretCard bookId={bookId} secret={secret} nameOf={nameOf} findings={secretFindings(secret.slug)} language={language} /></li>)}</ul>}
      </Section>

      <Section id={SECTION_IDS.threads} title={t("design.bible.sections.threads")}>
        <ThreadsSection data={data} source={source} onSaved={reload} />
        {/* The threads of many points (version 2), their statuses and the way to the whole network. */}
        {book && branch && (
          <Suspense fallback={null}>
            <ThreadsNetworkSection book={book} branch={branch} refreshKey={refreshKey} onWritten={reload} onOpenNetwork={() => navigate(planningHref(bookId, "network"))} />
          </Suspense>
        )}
      </Section>

      <Section id={SECTION_IDS.timeline} title={t("design.bible.sections.timeline")}>
        <TimelineSection data={data} language={language} shownChapters={shownChapters} onShowEntry={onShowEntry} />
      </Section>

      <Section id={SECTION_IDS.table} title={t("design.bible.sections.table")}>
        <Suspense fallback={null}>
          <DesignTable entries={entries} findings={data.findings} onShowEntry={onShowEntry} />
        </Suspense>
      </Section>

      <Section id={SECTION_IDS.guidelines} title={t("design.bible.sections.guidelines")}>
        <GuidelinesSection data={data} files={fileMap} source={source} onSaved={reload} />
      </Section>

      <Section id={SECTION_IDS.checks} title={t("design.bible.sections.checks")}>
        <ChecksSection findings={data.findings} language={language} shownChapters={shownChapters} onShowEntry={onShowEntry} book={book} branch={branch} state={state} />
      </Section>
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

function CanonList({ bookId, entries, empty }: { bookId: string; entries: readonly BibleCanonEntry[]; empty: string }) {
  const { t } = useTranslation();
  if (!entries.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {entries.map((entry) => (
        <li key={entry.path} data-bible-entry={entry.path} className="space-y-1.5 rounded-xl border p-3">
          <Link to={canonHref(bookId, entry.path)} aria-label={t("design.bible.open", { name: entry.name })} className="inline-flex min-h-6 items-center font-medium underline-offset-4 hover:underline">{entry.name}</Link>
          {entry.summary && <p className="text-sm text-muted-foreground">{entry.summary}</p>}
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
        <h4 id={`secret-${secret.slug}`} className="font-medium"><Link to={canonHref(bookId, secret.path)} className="underline-offset-4 hover:underline">{secret.title}</Link></h4>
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
          <Input id={`${id}-tone`} value={form.tone} disabled={busy} onChange={(event) => setForm({ ...form, tone: event.target.value })} className="h-9" />
        </div>
        <div className="space-y-1 md:col-span-2">
          <Label htmlFor={`${id}-audience`} className="text-xs font-medium">{t("bibleStudio.themes.audience")}</Label>
          <Input id={`${id}-audience`} aria-describedby={`${id}-audience-hint`} value={form.audience} disabled={busy} onChange={(event) => setForm({ ...form, audience: event.target.value })} className="h-9" />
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
