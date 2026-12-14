import { Button } from "@/components/ui/button";
import { Loader2, MessageSquarePlus, Trash2 } from "lucide-react";
import type { PanelCtx } from "./ctx";
import "@/i18n/assistant";

export function HistoryList({ c }: { c: PanelCtx }) {
  const { brainstorming, currentSession, deleteSavedSession, loadingSessions, newChat, openSession, sessions, setActiveTab, t } = c;


  // The Copilot lists its own chats; Brainstorming only the ones of its book.
  const listedSessions = sessions.filter((session) => (brainstorming ? session.mode === "brainstorming" && session.bookId === brainstorming.bookId : session.mode !== "brainstorming"));  return (
    <div className="space-y-2">
      <Button variant="outline" size="sm" className="w-full justify-start" onClick={() => void newChat()}>
        <MessageSquarePlus className="mr-2 h-4 w-4" />{t("assistant.newChat")}
      </Button>
      {loadingSessions && <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("assistant.loadingChats")}</div>}
      {!loadingSessions && listedSessions.length === 0 && <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{t("assistant.noSavedChats")}</p>}
      {listedSessions.map((session) => {
        const id = session.fileId ?? session.id;
        const active = (currentSession?.fileId ?? currentSession?.id) === id;
        return (
          <div key={id} className={active ? "flex items-center gap-2 rounded-xl border bg-primary/5 p-2" : "flex items-center gap-2 rounded-xl border p-2 hover:bg-muted/40"}>
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { void openSession(id); setActiveTab("chat"); }}>
              <p className="truncate text-sm font-medium">{session.title || t("assistant.untitledChat")}</p>
              <p className="truncate text-xs text-muted-foreground">{session.contextTitle || t("assistant.title")}</p>
            </button>
            {session.fileId && (
              <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0" onClick={() => void deleteSavedSession(session)} aria-label={t("assistant.deleteChat", { title: session.title || t("assistant.untitledChat") })} title={t("assistant.deleteChat", { title: session.title || t("assistant.untitledChat") })}>
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        );
      })}
    </div>
  );
}
