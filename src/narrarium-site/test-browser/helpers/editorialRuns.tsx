import { useState } from "react";
import EditorialRunsSection, { type EditorialRunsSectionProps } from "@/components/editorial/EditorialRunsSection";
import { NewEditorialRunButton } from "@/components/outline/studio/StudioOverview";

/**
 * The editorial runs as the Studio has them: the one «New editorial run» of its overview (the real button) opens the launcher the runs section owns, the way StudioTab wires the
 * two — a request the section follows once, and the section saying while it prepares the room.
 */
export function EditorialRunsStudio(props: Omit<EditorialRunsSectionProps, "launchRequest" | "onLauncherBusy">) {
  const [request, setRequest] = useState(0);
  const [opening, setOpening] = useState(false);
  return (
    <>
      <NewEditorialRunButton opening={opening} onClick={() => setRequest((count) => count + 1)} />
      <EditorialRunsSection {...props} launchRequest={request} onLauncherBusy={setOpening} />
    </>
  );
}
