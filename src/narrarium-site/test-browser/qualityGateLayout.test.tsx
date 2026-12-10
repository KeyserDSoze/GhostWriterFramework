import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "@/i18n";
import i18n from "@/i18n";
import { QualityGateFields } from "@/components/autopilot/review/QualityGateFields";
import { loadAutopilotTranslations } from "@/i18n/autopilot";

// The Review tab of the Autopilot Configuration: the five fields of a quality gate were five columns in a half-width box (labels crowded together). They wrap in at most three columns, the
// labels may take lines, the text is never under 12px and every control is 44px tall on a phone.

afterEach(() => cleanup());

describe.each(["en", "it"])("the quality gate fields (%s)", (language) => {
  it("lays the five fields out in at most three columns, with room, 12px text and 44px targets on a touch screen", async () => {
    await loadAutopilotTranslations();
    await i18n.changeLanguage(language);
    const value = { enabled: true, directorMinimum: "9", readersAverage: "8", readersIndividual: "8", wildcardsAverage: "8", wildcardsIndividual: "8" };
    render(<QualityGateFields scope="chapter" value={value} disabled={false} onChange={vi.fn()} />);
    const grid = document.querySelector("[data-quality-fields]") as HTMLElement;
    expect(grid.children).toHaveLength(5);
    expect(grid.className).not.toMatch(/grid-cols-5/);
    expect(grid.className).toMatch(/lg:grid-cols-3/);
    expect(grid.className).toMatch(/gap-x-4/);
    for (const trigger of document.querySelectorAll("button[role=combobox]")) expect(trigger.className).toContain("[@media(pointer:coarse)]:h-11");
    for (const label of grid.querySelectorAll("label")) {
      expect(label.className).toContain("text-xs");
      expect(label.className).not.toMatch(/text-\[(?:9|10|11)px\]/);
    }
    expect(document.querySelector("section label")?.className).toContain("[@media(pointer:coarse)]:min-h-11");
  });
});
