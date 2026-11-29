import { lazy, Suspense } from "react";

const Body = lazy(() => import("@/components/pwa/UpdateBlockedNoticeBody"));

/** Why the update that was asked for did not start: its words and buttons come with the first time it is needed, not with the shell. */
export function UpdateBlockedNotice() {
  return <Suspense fallback={null}><Body /></Suspense>;
}
