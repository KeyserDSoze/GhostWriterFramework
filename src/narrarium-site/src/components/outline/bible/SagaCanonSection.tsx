import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, ChevronDown, Library } from "lucide-react";
import { loadSagaScopeFiles, resolveSagaScope, sagaConflictText, type SagaScopeResolution } from "narrarium-engine";
import "@/i18n/sagaCanon";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { openSagaOfBook } from "@/saga/sagaOpen";
import type { BookEntry } from "@/types/settings";

type Loaded = { title: string; resolution: SagaScopeResolution } | null;

/**
 * The canon a volume inherits from its saga, in its Story Bible (A04): each entry of the saga with where it lives, the entries of the book that
 * specialize one, and the conflicts only the author settles (A05). Read only: the saga's files are edited in the saga. Nothing for a book
 * without a saga.
 */
export function SagaCanonSection({ book, branch, refreshKey, language }: { book: BookEntry; branch: string; refreshKey: string; language: string }) {
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState<Loaded>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const bookStore = createBrowserBookStore(book, branch);
      const saga = await openSagaOfBook(bookStore).catch(() => null);
      if (!saga) {
        if (alive) setLoaded(null);
        return;
      }
      const [sagaFiles, bookFiles] = await Promise.all([loadSagaScopeFiles(saga.store), loadSagaScopeFiles(bookStore)]);
      const uid = /^\s*uid:\s*(\S+)/m.exec(bookFiles.get("book.md") ?? "")?.[1] ?? null;
      const resolution = resolveSagaScope({ saga: { manifest: saga.manifest, files: sagaFiles }, book: { uid, files: bookFiles } });
      if (alive) setLoaded(resolution.legacy ? null : { title: saga.manifest.title, resolution });
    })();
    return () => { alive = false; };
  }, [book, branch, refreshKey]);
  if (!loaded) return null;
  const inherited = loaded.resolution.canon.filter((item) => item.scope === "saga");
  const specialized = loaded.resolution.canon.filter((item) => item.scope === "book" && item.specializes);
  return (
    <details className="group space-y-3 rounded-xl border p-3" data-saga-canon>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <Library className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span id="bible-saga-canon-title" className="block text-sm font-semibold">{t("sagaCanon.title")}</span>
          <span className="block text-xs text-muted-foreground">{t("sagaCanon.summary", { saga: loaded.title, count: inherited.length })}</span>
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground motion-safe:transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <p className="text-xs text-muted-foreground">{t("sagaCanon.from", { saga: loaded.title })}</p>
      {!loaded.resolution.member && <p className="text-sm">{t("sagaCanon.notMember")}</p>}
      {inherited.length > 0 ? (
        <ul className="grid gap-2 sm:grid-cols-2">
          {inherited.map((item) => (
            <li key={item.ref} className="min-w-0 rounded-lg border p-2 text-sm">
              <div className="flex flex-wrap items-center gap-2"><span className="font-medium break-words">{item.name}</span><span className="text-xs text-muted-foreground">{t(`sagaCanon.kind.${item.kind}`)}</span></div>
              {item.summary && <p className="mt-1 text-xs text-muted-foreground break-words">{item.summary}</p>}
              <p className="mt-1 text-xs text-muted-foreground break-all">{t("sagaCanon.where", { path: item.provenance.path })}</p>
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-muted-foreground">{t("sagaCanon.none")}</p>}
      {specialized.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-xs font-semibold">{t("sagaCanon.specialized")}</h4>
          <ul className="list-disc pl-5 text-xs">{specialized.map((item) => <li key={item.ref}>{t("sagaCanon.specializes", { name: item.name, of: item.specializes })}</li>)}</ul>
        </div>
      )}
      {loaded.resolution.conflicts.length > 0 && (
        <div className="space-y-1 rounded-lg border border-amber-500/60 bg-amber-50 p-2 text-amber-950 dark:bg-amber-950/30 dark:text-amber-100" role="note">
          <h4 className="flex items-center gap-1 text-xs font-semibold"><AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />{t("sagaCanon.conflicts")}</h4>
          <ul className="list-disc pl-5 text-xs">{loaded.resolution.conflicts.map((conflict, index) => <li key={`${conflict.refs.join("|")}-${index}`}>{sagaConflictText(conflict, language)}</li>)}</ul>
        </div>
      )}
    </details>
  );
}
