import { directSecretPath } from "@/assistant/secretPolicy";
import { workingCopyOwnerId } from "@/repository/bookLocator";
import { invalidateAssistantSecretContext } from "@/assistant/store";
import { loadWriterContext } from "@/assistant/context";
import { scrollBehavior } from "@/lib/motion";
import { useEffect } from "react";
import type { PanelCtx } from "./ctx";

export function usePanelContext(c: PanelCtx) {
  const { branch, busy, currentSession, location, messagesEndRef, route, setAvailableCount, setContextFiles, setContextLabel, setContextSummary, setCurrentSession, setSessionContext, settings, structures, toast, workingBranches } = c;


  const lastMessageText = currentSession?.messages[currentSession.messages.length - 1]?.text;
  useEffect(() => {
    if (busy) messagesEndRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "end" });
  }, [busy, lastMessageText]);

  useEffect(() => {
    let active = true;
    void loadWriterContext(location.pathname, settings, settings.books, structures, workingBranches, branch).then((ctx) => {
      if (!active) return;
      setContextLabel(ctx.title);
      setContextSummary(ctx.summary);
      setContextFiles(ctx.loadedFilePaths);
      setAvailableCount(ctx.availableFiles.length);
      setSessionContext(ctx.book && ctx.branch && ctx.noteTargetPath ? { bookId: workingCopyOwnerId(ctx.book), owner: ctx.book.owner, repo: ctx.book.repo, branch: ctx.branch, noteTargetPath: ctx.noteTargetPath } : undefined);
    }).catch((error) => {
      if (!active) return;
      setContextFiles([]);
      setSessionContext(undefined);
      toast({ title: settings.ui.language === "it" ? "Impossibile caricare il contesto repository" : "Could not load repository context", description: String(error), variant: "destructive" });
    });
    return () => {
      active = false;
    };
  }, [branch, location.pathname, settings, structures, workingBranches]);

  useEffect(() => {
    if (!currentSession) return;
    const safe = invalidateAssistantSecretContext(currentSession, directSecretPath(route));
    if (safe !== currentSession) setCurrentSession(safe);
  }, [route, currentSession, setCurrentSession]);}
