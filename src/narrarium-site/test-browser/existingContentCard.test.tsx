import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import i18n from "@/i18n";
import { ExistingContentCard } from "@/components/autopilot/config/ExistingContentCard";

afterEach(() => cleanup());

describe.each(["en", "it"])("the autopilot's choices for what already exists (%s)", (language) => {
  it("offers the five policies for the Synopsis and for the prose, with the safe default chosen, and says what each does", async () => {
    await i18n.changeLanguage(language);
    const onChange = vi.fn();
    render(<ExistingContentCard value={undefined} onChange={onChange} disabled={false} />);
    const radios = screen.getAllByRole("radio");
    // The Synopsis, the Scripts (the selective autopilot's Scripting) and the prose: five policies each.
    expect(radios).toHaveLength(15);
    const checked = radios.filter((radio) => (radio as HTMLInputElement).checked).map((radio) => (radio as HTMLInputElement).value);
    expect(checked).toEqual(["draft", "draft", "draft"]);
    fireEvent.click(radios[4]);
    expect(onChange).toHaveBeenCalledWith({ synopsis: "replace", prose: "draft" });
    fireEvent.click(radios[5]);
    expect(onChange).toHaveBeenLastCalledWith({ synopsis: "draft", prose: "draft", script: "keep" });
    fireEvent.click(radios[10]);
    expect(onChange).toHaveBeenLastCalledWith({ synopsis: "draft", prose: "keep" });
  });

  it("lets a chapter make a different choice than the book's, and takes it back (§10.1)", async () => {
    await i18n.changeLanguage(language);
    const onChange = vi.fn();
    const view = render(<ExistingContentCard value={{ synopsis: "draft", prose: "draft" }} onChange={onChange} disabled={false} chapters={[{ number: 1, title: "One" }, { number: 2, title: "Two" }]} />);
    fireEvent.change(screen.getByLabelText(i18n.t("existingContent.chapters.chapter") as string), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText(i18n.t("existingContent.chapters.prose") as string), { target: { value: "keep" } });
    fireEvent.click(screen.getByRole("button", { name: i18n.t("existingContent.chapters.add") as string }));
    expect(onChange).toHaveBeenLastCalledWith({ synopsis: "draft", prose: "draft", chapters: { 2: { prose: "keep" } } });
    view.rerender(<ExistingContentCard value={{ synopsis: "draft", prose: "draft", chapters: { 2: { prose: "keep" } } }} onChange={onChange} disabled={false} chapters={[{ number: 1, title: "One" }, { number: 2, title: "Two" }]} />);
    const list = document.querySelector<HTMLElement>("[data-existing-chapters] ul")!;
    expect(list.textContent).toContain(i18n.t("existingContent.chapters.item", { number: 2, title: "Two" }) as string);
    expect(list.textContent).toContain(i18n.t("existingContent.policy.keep") as string);
    fireEvent.click(screen.getByRole("button", { name: i18n.t("existingContent.chapters.remove", { number: 2 }) as string }));
    expect(onChange).toHaveBeenLastCalledWith({ synopsis: "draft", prose: "draft" });
  });
});
