import { ExternalLink } from "lucide-react";
import { safeExternalHref } from "narrarium-engine";

/**
 * A source of a research as a link only when its address is a web address (http or https, without credentials): any other address — `javascript:`,
 * `data:`, a relative one — is shown as its title, as text (F-R1, A61). A report is data written by providers, models and anyone who can commit to
 * the book; a link of it never runs a script.
 */
export function SourceLink({ url, title, className, icon = "after" }: { url?: string; title: string; className?: string; icon?: "before" | "after" }) {
  const href = safeExternalHref(url);
  if (!href) return <span className="break-words">{title}</span>;
  const mark = <ExternalLink className={icon === "before" ? "mt-0.5 h-3 w-3 shrink-0" : "ml-1 inline h-3.5 w-3.5"} aria-hidden="true" />;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {icon === "before" ? mark : null}
      {icon === "before" ? <span className="break-words">{title}</span> : title}
      {icon === "after" ? mark : null}
    </a>
  );
}
