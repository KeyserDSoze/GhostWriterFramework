import { type ContextCompaction, useAssistantStore } from "@/assistant/store";
import { Suspense, useMemo } from "react";
import { canUndoCompaction, withNextUncompacted } from "@/assistant/contextCompaction";
import { CompactionMarker } from "./lazyParts";
import type { PanelCtx } from "./ctx";

export function useContextMarkers(c: PanelCtx) {
  const { currentSession } = c;


  // The markers of the compactions of the chat, each after the last message it summarised (before the first message, for one whose messages were archived).
  const compactions = currentSession?.contextCompactions ?? [];
  const inForce = compactions.length ? compactions[compactions.length - 1] : null;
  const messageIds = new Set((currentSession?.messages ?? []).map((message) => message.id));
  const markersAfter = new Map<string, ContextCompaction[]>();
  for (const compaction of compactions) if (messageIds.has(compaction.throughMessageId)) markersAfter.set(compaction.throughMessageId, [...(markersAfter.get(compaction.throughMessageId) ?? []), compaction]);
  const orphanMarkers = compactions.filter((compaction) => !messageIds.has(compaction.throughMessageId));
  const undoable = currentSession ? canUndoCompaction(currentSession) : false;
  // The messages a chat too large to keep moved to its archive (and those of an older chat's compaction): still in the chat, read-only.
  const archivedMessages = useMemo(() => (currentSession?.losslessSegments ?? []).flatMap((segment) => segment.messages), [currentSession?.losslessSegments]);
  const renderMarker = (compaction: ContextCompaction) => (
    <Suspense key={`marker-${compaction.id}`} fallback={null}>
      <CompactionMarker compaction={compaction} active={compaction.id === inForce?.id} canUndo={undoable} onUndo={(undo) => { if (currentSession) useAssistantStore.getState().updateSession(currentSession.id, (current) => withNextUncompacted(current, undo)); }} />
    </Suspense>
  );
  Object.assign(c, { markersAfter, orphanMarkers, archivedMessages, renderMarker });
}
