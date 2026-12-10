import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { AutopilotStateSummary } from "narrarium-engine";
import "@/i18n";
import i18n from "@/i18n";
import { stoppedHeadline } from "@/autopilot/pilotModel";
import { StatusPill } from "@/components/autopilot/band/parts";

// A pilot whose every enabled stage is done is «finished» (the engine says `completed`): the band says so with the pilot's headline, never «Paused» with a Studio message.

const pilot = { next: { primary: { id: "finished-plan", stage: null, label: { en: "Done", it: "Fatto" }, hint: { en: "", it: "" } }, headline: { en: "Every stage of the plan is done", it: "Ogni fase del piano è finita" }, secondary: [], stage: null } } as unknown as AutopilotStateSummary["pilot"];

afterEach(() => cleanup());

describe("a finished pilot", () => {
  it("says the pilot's headline when completed, in both languages, and nothing while it runs", () => {
    expect(stoppedHeadline({ status: "completed", pilot }, "en")).toBe("Every stage of the plan is done");
    expect(stoppedHeadline({ status: "completed", pilot }, "it")).toBe("Ogni fase del piano è finita");
    expect(stoppedHeadline({ status: "running", pilot }, "en")).toBeNull();
    expect(stoppedHeadline({ status: "completed", pilot: undefined }, "en")).toBeNull();
  });

  it.each([["en", "Finished"], ["it", "Finito"]])("the status chip says «finished», not «Paused» or «Completed» (%s)", async (language, word) => {
    await i18n.changeLanguage(language);
    render(<StatusPill status="completed" finished />);
    const chip = document.querySelector("[data-band-status]") as HTMLElement;
    expect(chip).toHaveAttribute("data-pilot-finished");
    expect(chip.textContent).toContain(word);
    expect(screen.queryByText(/Paused|In pausa/)).toBeNull();
  });
});
