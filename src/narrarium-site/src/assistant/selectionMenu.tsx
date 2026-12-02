import { Bot, GitMerge, HelpCircle, PencilLine, RefreshCcw } from "lucide-react";
import i18n from "@/i18n";
import "@/i18n/copilotSelection";
import { parseAppRoute } from "@/assistant/context";
import { requestCopilot } from "@/assistant/composerRequest";
import { useAssistantStore } from "@/assistant/store";
import { selectionMenuRegistry } from "@/components/editor/selectionMenuStore";

/**
 * The Copilot in the menu of a selection (mandate 2 §10) — the right-click menu, its keyboard opening (Shift+F10, the Menu key) and on a touch screen the
 * menu of the floating button —, on the text of any page of a book, in a text field too: «Ask the Copilot about this», «Explain this», «Edit with a
 * prompt…», «Regenerate with a prompt…», «Merge with a prompt…». Each opens the Copilot with the request in its composer, the passage quoted, for the
 * author to complete and send: the Copilot then works with its own tools, their switches and their confirmations — no second way to the AI here.
 */

const PASSAGE_MAX = 2000;
const ACTIONS = [
  { id: "ask", icon: Bot },
  { id: "explain", icon: HelpCircle },
  { id: "edit", icon: PencilLine },
  { id: "regenerate", icon: RefreshCcw },
  { id: "merge", icon: GitMerge },
] as const;

interface CopilotSelectionContext {
  text: string;
}

/** The text selected where the menu opened: in a text field, its own selection; elsewhere, the page's. */
function selectedText(target: EventTarget | null, selection: Selection | null): string {
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    const start = target.selectionStart ?? 0;
    const end = target.selectionEnd ?? 0;
    return end > start ? target.value.slice(start, end) : "";
  }
  return selection && !selection.isCollapsed ? selection.toString() : "";
}

/** What the menu keeps of a selection on a page of a book (`null` elsewhere, or with nothing selected). */
export function copilotSelectionContext(target: EventTarget | null, selection: Selection | null, pathname: string): CopilotSelectionContext | null {
  if (!("bookId" in parseAppRoute(pathname))) return null;
  const text = selectedText(target, selection).replace(/\s+/g, " ").trim();
  if (text.length < 2) return null;
  return { text: text.length > PASSAGE_MAX ? `${text.slice(0, PASSAGE_MAX - 1)}…` : text };
}

/** Opens the Copilot with the request of an item in its composer. */
export function askCopilotAbout(action: (typeof ACTIONS)[number]["id"], text: string): void {
  requestCopilot(i18n.t(`copilotSelection.request.${action}`, { text }));
  useAssistantStore.getState().launch("chat");
}

/** Adds the Copilot's items to the menu of a selection; returns what takes them away. */
export function registerCopilotSelectionMenu(): () => void {
  return selectionMenuRegistry.getState().register({
    id: "copilot-selection",
    editable: true,
    capture: (target, selection) => copilotSelectionContext(target, selection, window.location.pathname),
    render: ({ context, close }) => {
      const { text } = context as CopilotSelectionContext;
      return (
        <div role="group" aria-label={i18n.t("copilotSelection.group")} data-copilot-selection="">
          <div className="px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground" aria-hidden="true">{i18n.t("copilotSelection.group")}</div>
          {ACTIONS.map(({ id, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="menuitem"
              tabIndex={-1}
              data-copilot-selection-action={id}
              onClick={() => {
                close();
                askCopilotAbout(id, text);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="line-clamp-2 min-w-0 flex-1 break-words">{i18n.t(`copilotSelection.${id}`)}</span>
            </button>
          ))}
        </div>
      );
    },
  });
}
