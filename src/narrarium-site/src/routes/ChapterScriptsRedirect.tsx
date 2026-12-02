import { Navigate, useLocation, useParams } from "react-router-dom";

/** The Scripts of a chapter moved into the Scripting environment (mandate 2 §6.1): the old address still opens them, at their new one. */
export function ChapterScriptsRedirect() {
  const { bookId = "", chapterId = "" } = useParams();
  const { search, hash } = useLocation();
  return <Navigate to={`/app/books/${encodeURIComponent(bookId)}/scripting/${encodeURIComponent(chapterId)}${search}${hash}`} replace />;
}
