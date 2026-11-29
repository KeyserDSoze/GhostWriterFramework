import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import MoreSheet from "@/components/layout/MoreSheet";
import { BranchButton } from "@/components/branches/BranchButton";

// #136: what the top bar of a phone keeps out of sight is one tap away in a sheet, with each thing under its name; and the controls that live in the bar and in the sheet say their words in the sheet.

const t = (key: string) => i18n.t(key) as string;

beforeEach(async () => { await i18n.changeLanguage("en"); });
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("en");
});

describe("the sheet of what the bar keeps out", () => {
  const sections = [
    { id: "costs", label: "Costs", node: <a href="/app/costs">22.42 USD</a> },
    { id: "branch", label: "Branch", node: <button type="button">feature/the-long-tide</button> },
  ];

  it("is a dialog named «More», with each section under its own name", () => {
    render(<MoreSheet open onOpenChange={() => undefined} sections={sections} />);
    const dialog = screen.getByRole("dialog", { name: t("shell.moreTitle") });
    expect(within(dialog).getByRole("heading", { name: "Costs", level: 3 })).toBeInTheDocument();
    expect(within(dialog).getByRole("heading", { name: "Branch", level: 3 })).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "22.42 USD" })).toHaveAttribute("href", "/app/costs");
    expect(dialog).toHaveAccessibleDescription(t("shell.moreLabel"));
  });

  it("hides the section that has nothing to show (a lazy control that drew nothing), with its name", () => {
    render(<MoreSheet open onOpenChange={() => undefined} sections={sections} />);
    const section = document.querySelector("[data-more-section='costs']") as HTMLElement;
    expect(section.className).toContain("[&:has(>div:empty)]:hidden");
  });

  it("closes with its button and with Escape", () => {
    const onOpenChange = vi.fn();
    render(<MoreSheet open onOpenChange={onOpenChange} sections={sections} />);
    fireEvent.click(screen.getByRole("button", { name: t("common.close") }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledTimes(2);
  });

  it("is drawn nowhere while it is closed", () => {
    render(<MoreSheet open={false} onOpenChange={() => undefined} sections={sections} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is in Italian", async () => {
    await i18n.changeLanguage("it");
    render(<MoreSheet open onOpenChange={() => undefined} sections={sections} />);
    expect(screen.getByRole("dialog", { name: "Altro" })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription("Altro: costi, ramo, repository, pannelli");
  });
});

describe("the controls of the bar, drawn in a row of the sheet", () => {
  it("the branch says its name and what concerns it in words, not as an icon", () => {
    render(<BranchButton bookId="b" branch="feature/the-long-tide" pending mode="off" expanded onOpen={() => undefined} />);
    const button = screen.getByTestId("branch-button");
    expect(button).toHaveTextContent("feature/the-long-tide");
    expect(button).toHaveTextContent(t("branchesShell.trigger.pending"));
    expect(button.querySelector("span.hidden")).toBeNull();
  });

  it("in the bar (not expanded) the name of the branch is hidden on a phone, and the button keeps its full name", () => {
    render(<BranchButton bookId="b" branch="feature/the-long-tide" pending={false} mode="open-focus" onOpen={() => undefined} />);
    expect(screen.getByTestId("branch-button")).toHaveAttribute("aria-label", expect.stringContaining("feature/the-long-tide"));
    expect(screen.getByText("feature/the-long-tide")).toHaveClass("hidden", "sm:inline");
  });
});
