import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { EnvironmentActionCard } from "@/components/assistant/EnvironmentActionCard";
import type { AssistantAction } from "@/assistant/store";
import { isEnvironmentActionPreview } from "@/assistant/environment/ids";
import { accessibilityProblems } from "./helpers/a11y";

// The card of a change of the environments shows what changes as two lines — how it is now and how it will be — in words, so that the difference is never carried by colour alone,
// next to the warnings (calls and money) and the author's choice.

type Action = Extract<AssistantAction, { kind: "confirm-environment-action" }>;

const action = (patch: Partial<Action["preview"]> = {}): Action => ({
  kind: "confirm-environment-action",
  bookId: "book-1",
  tool: "control-run",
  args: { run: "run-abc12345", action: "continue" },
  preview: { title: "Carry on the run run-abc12345", lines: ["run-abc12345: Chapter 1 (chapter-design)"], changes: [{ label: "Status of the run", before: "Paused", after: "resumed and carried on" }], warnings: ["About 4–9 AI calls for the whole run."], confirm: "Carry it on", ...patch },
});

afterEach(() => cleanup());

describe.each(["en", "it"] as const)("the card of a change with a before and an after (%s)", (language) => {
  it("lists every change with how it is now and how it will be, labelled, and keeps the confirm and cancel buttons", async () => {
    await i18n.changeLanguage(language);
    const onConfirm = vi.fn();
    render(<EnvironmentActionCard action={action()} busy={false} running={false} enabled onConfirm={onConfirm} onCancel={vi.fn()} />);
    const list = document.querySelector("[data-environment-changes]") as HTMLElement;
    const item = within(list).getByText("Status of the run").closest("li") as HTMLElement;
    expect(item).toHaveTextContent(`${i18n.t("environmentCopilot.card.before")}: Paused`);
    expect(item).toHaveTextContent(`${i18n.t("environmentCopilot.card.after")}: resumed and carried on`);
    expect(i18n.t("environmentCopilot.card.before")).not.toBe(i18n.t("environmentCopilot.card.after"));
    expect(screen.getByText("About 4–9 AI calls for the whole run.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Carry it on" })).toBeEnabled();
    expect(accessibilityProblems()).toEqual([]);
  });

  it("shows no list of changes when the preview has none", async () => {
    await i18n.changeLanguage(language);
    render(<EnvironmentActionCard action={action({ changes: undefined })} busy={false} running={false} enabled onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(document.querySelector("[data-environment-changes]")).toBeNull();
  });
});

describe("what a card may hold", () => {
  it("accepts a preview whose changes are short labelled texts, and refuses one whose changes are not", () => {
    expect(isEnvironmentActionPreview(action().preview)).toBe(true);
    expect(isEnvironmentActionPreview({ ...action().preview, changes: [{ label: "", before: "a", after: "b" }] })).toBe(false);
    expect(isEnvironmentActionPreview({ ...action().preview, changes: [{ label: "x", before: "a" }] })).toBe(false);
    expect(isEnvironmentActionPreview({ ...action().preview, changes: "x" })).toBe(false);
    expect(isEnvironmentActionPreview({ ...action().preview, changes: [{ label: "x", before: "a".repeat(1_001), after: "b" }] })).toBe(false);
  });
});
