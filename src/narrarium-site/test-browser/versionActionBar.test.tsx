import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import "@/i18n/versionActions";
import { VersionActionBar, type VersionActionBarProps } from "@/components/compare/VersionActionBar";

// The action bar of the universal comparison (mandate 2 §8): the same six actions in the three environments, a real toolbar (one Tab stop, arrows and
// Home/End move between its buttons, the host's own controls included), stacked full width on a phone, in both languages; «Regenerate» and «Merge» open
// their form here (focus in the field, Escape closes it and gives the focus back), and the host does the rest.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;

function renderBar(overrides: Partial<VersionActionBarProps> = {}) {
  const handlers = { onKeep: vi.fn(), onUse: vi.fn(), onDirector: vi.fn(), onReaders: vi.fn(), onRegenerate: vi.fn(), onMerge: vi.fn() };
  render(
    <VersionActionBar label="Chapter 3 · The vault" level="design" {...handlers} {...overrides}>
      <button type="button" data-host-control="">Show differences</button>
    </VersionActionBar>,
  );
  return handlers;
}

const toolbar = () => screen.getByRole("toolbar");

beforeEach(async () => {
  await i18n.changeLanguage("en");
});
afterEach(() => cleanup());

describe("the action bar of the universal comparison", () => {
  it.each(["en", "it"])("offers the six actions in a toolbar named after what it acts on (%s)", async (language) => {
    await i18n.changeLanguage(language);
    renderBar();
    expect(toolbar()).toHaveAccessibleName(t("versionActions.toolbar", { what: "Chapter 3 · The vault" }));
    for (const action of ["keep", "use", "director", "readers", "regenerate", "merge"]) {
      expect(within(toolbar()).getByRole("button", { name: t(`versionActions.actions.${action}`) })).toHaveAttribute("data-version-action", action);
    }
    expect(within(toolbar()).getByRole("button", { name: "Show differences" })).toBeInTheDocument();
  });

  it("is stacked full width on a phone and in a row from the small breakpoint", () => {
    renderBar();
    const classes = toolbar().className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["flex", "flex-col", "sm:flex-row", "sm:flex-wrap"]));
    for (const button of within(toolbar()).getAllByRole("button").filter((element) => element.hasAttribute("data-version-action"))) {
      expect(button.className.split(/\s+/)).toEqual(expect.arrayContaining(["w-full", "sm:w-auto", "min-h-11", "sm:min-h-9", "[@media(pointer:coarse)]:min-h-11"]));
    }
  });

  it("moves with the arrow keys, Home and End, across its buttons and the host's controls", () => {
    renderBar();
    const buttons = within(toolbar()).getAllByRole("button");
    buttons[0].focus();
    fireEvent.keyDown(toolbar(), { key: "ArrowRight" });
    expect(buttons[1]).toHaveFocus();
    fireEvent.keyDown(toolbar(), { key: "End" });
    expect(screen.getByRole("button", { name: "Show differences" })).toHaveFocus();
    fireEvent.keyDown(toolbar(), { key: "ArrowRight" });
    expect(buttons[0]).toHaveFocus();
    fireEvent.keyDown(toolbar(), { key: "ArrowLeft" });
    expect(screen.getByRole("button", { name: "Show differences" })).toHaveFocus();
    fireEvent.keyDown(toolbar(), { key: "Home" });
    expect(buttons[0]).toHaveFocus();
  });

  it("calls the host for the four direct actions, and never for an action that is off (its reason said)", () => {
    const handlers = renderBar({ actions: { use: { disabled: "The entry changed since." }, readers: { hidden: true } } });
    fireEvent.click(screen.getByRole("button", { name: t("versionActions.actions.keep") }));
    fireEvent.click(screen.getByRole("button", { name: t("versionActions.actions.director") }));
    expect(handlers.onKeep).toHaveBeenCalledTimes(1);
    expect(handlers.onDirector).toHaveBeenCalledTimes(1);
    const use = screen.getByRole("button", { name: t("versionActions.actions.use") });
    expect(use).toBeDisabled();
    expect(use).toHaveAccessibleDescription("The entry changed since.");
    expect(screen.queryByRole("button", { name: t("versionActions.actions.readers") })).toBeNull();
  });

  it("asks for a prompt before regenerating, and gives it to the host", () => {
    const handlers = renderBar();
    const trigger = screen.getByRole("button", { name: t("versionActions.actions.regenerate") });
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const field = screen.getByLabelText(t("versionActions.regenerate.label"));
    expect(field).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: t("versionActions.regenerate.submit") }));
    expect(screen.getByRole("alert")).toHaveTextContent(t("versionActions.regenerate.empty"));
    expect(handlers.onRegenerate).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "Darker, and keep the bell" } });
    fireEvent.click(screen.getByRole("button", { name: t("versionActions.regenerate.submit") }));
    expect(handlers.onRegenerate).toHaveBeenCalledWith("Darker, and keep the bell");
    expect(document.querySelector("[data-version-form]")).toBeNull();
  });

  it("merges with what to keep of A and of B, or lets the system choose; Escape closes the form", () => {
    const handlers = renderBar({ brainstormer: true, mergeWith: [{ ref: { kind: "current" }, label: "The current entry" }, { ref: { kind: "candidate", id: "cand-other" }, label: "Another draft" }] });
    const trigger = screen.getByRole("button", { name: t("versionActions.actions.merge") });
    fireEvent.click(trigger);
    const form = document.querySelector<HTMLElement>("[data-version-form='merge']")!;
    expect(within(form).getByLabelText(t("versionActions.merge.promptLabel"))).toHaveFocus();
    // Instructed without a prompt: refused, said.
    fireEvent.click(within(form).getByRole("button", { name: t("versionActions.merge.submit") }));
    expect(within(form).getByRole("alert")).toHaveTextContent(t("versionActions.merge.empty"));
    fireEvent.change(within(form).getByLabelText(t("versionActions.merge.withLabel")), { target: { value: "1" } });
    fireEvent.change(within(form).getByLabelText(t("versionActions.merge.promptLabel")), { target: { value: "The night of B, the boats of A" } });
    fireEvent.click(within(form).getByLabelText(t("versionActions.merge.brainstormer")));
    fireEvent.click(within(form).getByRole("button", { name: t("versionActions.merge.submit") }));
    expect(handlers.onMerge).toHaveBeenCalledWith({ prompt: "The night of B, the boats of A", mode: "instructed", a: { kind: "candidate", id: "cand-other" }, brainstormer: true });

    fireEvent.click(trigger);
    const again = document.querySelector<HTMLElement>("[data-version-form='merge']")!;
    fireEvent.click(within(again).getByLabelText(t("versionActions.merge.creative")));
    fireEvent.click(within(again).getByRole("button", { name: t("versionActions.merge.submit") }));
    expect(handlers.onMerge).toHaveBeenLastCalledWith({ prompt: "", mode: "creative", a: { kind: "current" }, brainstormer: false });

    fireEvent.click(trigger);
    fireEvent.keyDown(document.querySelector<HTMLElement>("[data-version-form='merge']")!, { key: "Escape" });
    expect(document.querySelector("[data-version-form]")).toBeNull();
  });

  it("opens the merge form on the way the host asks (the system chooses, the prompt only a wish) and goes back to it after each merge", () => {
    const handlers = renderBar({ mergeMode: "creative" });
    const trigger = screen.getByRole("button", { name: t("versionActions.actions.merge") });
    fireEvent.click(trigger);
    const form = document.querySelector<HTMLElement>("[data-version-form='merge']")!;
    expect((form.querySelector("[data-version-merge-mode='creative']") as HTMLInputElement).checked).toBe(true);
    // A wish may be left empty: no refusal.
    fireEvent.click(within(form).getByRole("button", { name: t("versionActions.merge.submit") }));
    expect(handlers.onMerge).toHaveBeenLastCalledWith({ prompt: "", mode: "creative", a: { kind: "current" }, brainstormer: false });
    fireEvent.click(trigger);
    const again = document.querySelector<HTMLElement>("[data-version-form='merge']")!;
    fireEvent.click(within(again).getByLabelText(t("versionActions.merge.instructed")));
    fireEvent.click(within(again).getByRole("button", { name: t("versionActions.merge.submit") }));
    expect(within(again).getByRole("alert")).toHaveTextContent(t("versionActions.merge.empty"));
    fireEvent.change(within(again).getByLabelText(t("versionActions.merge.promptLabel")), { target: { value: "Keep the dusk." } });
    fireEvent.click(within(again).getByRole("button", { name: t("versionActions.merge.submit") }));
    fireEvent.click(trigger);
    expect((document.querySelector("[data-version-form='merge'] [data-version-merge-mode='creative']") as HTMLInputElement).checked).toBe(true);
  });

  it("says which action is being carried out, and every action waits meanwhile", () => {
    renderBar({ busy: "merge" });
    expect(screen.getByRole("status")).toHaveTextContent(t("versionActions.working"));
    for (const button of within(toolbar()).getAllByRole("button").filter((element) => element.hasAttribute("data-version-action"))) expect(button).toBeDisabled();
  });

  it("keeps a host's own words and data attribute", () => {
    renderBar({ labels: { use: "Use draft" }, actionAttribute: "data-draft-action" });
    expect(screen.getByRole("button", { name: "Use draft" })).toHaveAttribute("data-draft-action", "use");
  });
});
