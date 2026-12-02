import { useId, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, Loader2, Waypoints } from "lucide-react";
import "@/i18n/network";
import { RoleTag, StatusPair, useCapped } from "@/components/network/networkParts";
import { ThreadsUpgrade } from "@/components/network/ThreadsUpgrade";
import { useNarrativeNetwork } from "@/network/useNarrativeNetwork";
import { holderLabel, placeLabel, refLabel, scenePlace, type NetworkChapterRow, type NetworkData } from "@/network/networkModel";
import { chapterNetwork, chapterNetworkEmpty, type ChapterPointLine } from "@/network/networkInsights";
import { threadsNeedUpgrade } from "@/network/networkWrites";
import type { BookEntry } from "@/types/settings";

/** How many lines a part of the panel shows before «Show all». */
const PART_LINES = 8;

export interface ChapterNetworkPanelProps {
  book: BookEntry;
  branch: string;
  /** The chapter: found by its uid, else by its folder, else by its number. */
  chapter: { number: number; slug: string; uid?: string; title: string };
  refreshKey: string;
  /** Accepted as `NetworkView` accepts it; the panel says nothing in the engine's words, so its texts follow the interface. */
  language?: string;
  /** Whether the panel starts open (default). */
  defaultOpen?: boolean;
  /** The volumes of the saga in reading order, when the book belongs to one. */
  volumes?: ReadonlyArray<{ uid: string; title: string }>;
  /** Whether the viewer may change the book (the author): the conversion of the threads of the old format. Default true. */
  canEdit?: boolean;
  /** Called after the panel wrote to the book (the conversion of the threads). */
  onWritten?: () => void;
}

function rowOf(data: NetworkData, chapter: ChapterNetworkPanelProps["chapter"]): NetworkChapterRow | undefined {
  const byUid = chapter.uid ? data.sources.uidIndex.chapterByUid.get(chapter.uid) : undefined;
  if (byUid) return data.chapterByNumber.get(byUid.number);
  return data.chapters.find((row) => row.slug === chapter.slug) ?? data.chapterByNumber.get(chapter.number);
}

/**
 * The network of one chapter, next to its text: what leads to it, what it must plant, recall and pay off, what depends on it later, the stages of the
 * arcs in it, what it must not reveal yet, its obligations and what its characters (and the reader) do not know yet, its scenes, and how much of what is
 * designed here is written (`chapterThreads`, `sceneObligations`). Compact and collapsible; a chapter nothing reaches says so. Threads of the old format
 * are not read: the panel says so, and offers their conversion to the author.
 */
export function ChapterNetworkPanel({ book, branch, chapter, refreshKey, defaultOpen = true, volumes = [], canEdit = true, onWritten }: ChapterNetworkPanelProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const bodyId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [notice, setNotice] = useState("");
  const network = useNarrativeNetwork(book, branch, refreshKey, volumes);
  const data = network.data;
  const row = data ? rowOf(data, chapter) : undefined;
  const view = useMemo(() => (data && row ? chapterNetwork(data, row) : null), [data, row]);
  const legacy = data?.threadsFile && threadsNeedUpgrade(data) ? data.threadsFile : null;

  let body: ReactNode;
  if (network.state === "loading") body = <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("network.loading")}</p>;
  else if (!data) body = <p role="alert" className="text-sm text-destructive">{t(network.error === "missing" ? "network.missingCopy" : "network.failed")}</p>;
  else if (!row || !view) body = <p className="text-sm text-muted-foreground">{t("network.chapter.notFound")}</p>;
  // With the threads unread, «nothing reaches this chapter» would not be true: the conversion above says why.
  else if (chapterNetworkEmpty(view)) body = legacy ? null : <p className="text-sm text-muted-foreground">{t("network.chapter.none")}</p>;
  else {
    const obligations = view.obligations;
    const contract = obligations.chapterContract;
    body = (
      <div className="flex min-w-0 flex-col gap-3">
        <p className="text-xs text-muted-foreground">
          <span className="font-medium">{t(row.written ? "network.chapter.written" : "network.chapter.notWritten")}</span>{" "}
          <span>{t("network.chapter.status", view.counts)}</span>
        </p>
        <Part title={t("network.chapter.incoming")} lines={view.incoming} data={data} withPlace />
        <Part title={t("network.chapter.plant")} lines={view.plant} data={data} />
        <Part title={t("network.chapter.recall")} lines={view.recall} data={data} />
        <Part title={t("network.chapter.payoffs")} lines={view.payoffs} data={data} />
        <Part title={t("network.chapter.other")} lines={view.other} data={data} />
        <Part title={t("network.chapter.outgoing")} lines={view.outgoing} data={data} withPlace />
        <Part title={t("network.chapter.arcs")} lines={view.stages} data={data} />
        {obligations.secrets.items.length > 0 && (
          <Region title={t("network.chapter.secrets")}>
            <CappedList items={obligations.secrets.items} render={(secret) => (
              <li key={secret.slug} className="break-words">{secret.revealChapter !== undefined ? t("network.chapter.secretUntil", { title: secret.title, chapter: secret.revealChapter }) : t("network.chapter.secretNever", { title: secret.title })}</li>
            )} />
          </Region>
        )}
        {contract && (
          <Region title={t("network.chapter.obligations")}>
            <div className="flex min-w-0 flex-col gap-1 text-sm">
              {contract.objective && <p className="break-words">{t("network.chapter.objective", { text: contract.objective })}</p>}
              <Clause title={t("network.chapter.must")} items={contract.must.map((item) => ({ id: item.id, text: item.text }))} />
              <Clause title={t("network.chapter.mustNot")} items={contract.mustNot.map((item) => ({ id: item.id, text: item.text }))} />
              <Clause title={t("network.chapter.may")} items={contract.may.map((item) => ({ id: item.id, text: item.text }))} />
            </div>
          </Region>
        )}
        {obligations.limits.items.length > 0 && (
          <Region title={t("network.chapter.limits")}>
            <CappedList items={obligations.limits.items} render={(limit) => (
                <li key={`${limit.who}|${limit.proposition}`} className="break-words">
                  <span>{t("network.chapter.limit", { who: holderLabel(t, data, limit.who), state: t(`network.knowledgeStates.${limit.state}`), statement: limit.statement })}</span>
                  {limit.until && <> <span className="text-muted-foreground">{t("network.chapter.until", { place: placeLabel(t, data, limit.until) })}</span></>}
                </li>
              )} />
          </Region>
        )}
        {view.scenes.some(({ obligations: scene }) => scene.points.total > 0 || scene.contract) && (
          <Region title={t("network.chapter.scenes")}>
            <ul className="flex min-w-0 flex-col gap-2 text-sm">
              {view.scenes.filter(({ obligations: scene }) => scene.points.total > 0 || scene.contract).map(({ scene, obligations: sceneObligations }) => (
                <li key={scene.ref} className="min-w-0">
                  <p className="font-medium">{scenePlace(t, scene)}</p>
                  {sceneObligations.contract?.objective && <p className="break-words text-xs">{t("network.chapter.objective", { text: sceneObligations.contract.objective })}</p>}
                  <ul className="list-disc pl-5 text-xs">
                    {uniquePoints(sceneObligations.points.items).map((edge) => (
                      <li key={edge.key} className="break-words"><RoleTag role={edge.role} />{edge.label ? ` — ${edge.label}` : ""}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </Region>
        )}
      </div>
    );
  }

  return (
    <section data-network-chapter aria-labelledby={titleId} className="min-w-0 max-w-full rounded-xl border p-3">
      <h3 className="text-sm font-semibold">
        <button
          type="button"
          id={titleId}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((value) => !value)}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11"
        >
          {open ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
          <Waypoints className="h-4 w-4 text-primary" aria-hidden="true" />
          {t("network.chapter.title")}
        </button>
      </h3>
      {open && (
        <div id={bodyId} className="mt-2 flex min-w-0 flex-col gap-3">
          {legacy && data && (canEdit && network.store
            ? <ThreadsUpgrade key={legacy.hash} level={4} store={network.store} file={legacy} sources={data.sources} onDone={(text) => { setNotice(text); network.reload(); onWritten?.(); }} onReload={() => { setNotice(""); network.reload(); }} />
            : <p role="note" className="text-sm text-muted-foreground">{t("network.upgrade.title")}</p>)}
          {body}
        </div>
      )}
      <p role="status" className={notice ? "mt-2 text-sm font-medium" : "sr-only"}>{notice}</p>
    </section>
  );
}

function uniquePoints(edges: ReadonlyArray<{ id: string; role?: string; label?: string; attributes?: Record<string, string | number | boolean> }>): Array<{ key: string; role: string; label?: string }> {
  const seen = new Map<string, { key: string; role: string; label?: string }>();
  for (const edge of edges) {
    const key = String(edge.attributes?.point ?? edge.id);
    if (!seen.has(key)) seen.set(key, { key, role: edge.role ?? "", ...(edge.label ? { label: edge.label } : {}) });
  }
  return [...seen.values()];
}

function CappedList<T>({ items, render }: { items: readonly T[]; render: (item: T) => ReactNode }) {
  const { shown, more } = useCapped(items, PART_LINES);
  return (
    <>
      <ul className="list-disc space-y-0.5 pl-5 text-sm">{shown.map(render)}</ul>
      {more}
    </>
  );
}

function Region({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-1">
      <h4 id={id} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h4>
      {children}
    </section>
  );
}

function Clause({ title, items }: { title: string; items: Array<{ id: string; text: string }> }) {
  if (!items.length) return null;
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium">{title}</p>
      <ul className="list-disc pl-5">{items.map((item) => <li key={item.id} className="break-words">{item.text}</li>)}</ul>
    </div>
  );
}

/** A part of the panel: its points, one line each even when several threads share one, with the design apart from the prose. */
function Part({ title, lines, data, withPlace = false }: { title: string; lines: ChapterPointLine[]; data: NetworkData; withPlace?: boolean }) {
  const { t } = useTranslation();
  const { shown, more } = useCapped(lines, PART_LINES);
  if (!lines.length) return null;
  const ownerText = (owner: string) => (owner.startsWith("thread:") ? t("network.chapter.inThread", { thread: refLabel(t, data, owner) }) : refLabel(t, data, owner));
  return (
    <Region title={title}>
      <ul className="flex min-w-0 flex-col gap-1.5 text-sm">
        {shown.map((line) => (
          <li key={line.key} className="flex min-w-0 flex-col gap-0.5 rounded-md border p-2">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <RoleTag role={line.role} stageKind={line.stageKind} className="font-medium" />
              {withPlace && <span className="text-xs text-muted-foreground">{placeLabel(t, data, line.target)}</span>}
            </span>
            {line.label && <span className="whitespace-pre-line break-words">{line.label}</span>}
            <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">{line.owners.map((owner) => <span key={owner}>{ownerText(owner)}</span>)}</span>
            <StatusPair design={line.designStatus} prose={line.proseStatus} />
          </li>
        ))}
      </ul>
      {more}
    </Region>
  );
}
