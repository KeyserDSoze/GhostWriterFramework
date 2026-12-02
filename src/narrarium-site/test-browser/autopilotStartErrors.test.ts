import { beforeAll, describe, expect, it } from "vitest";
import { AutopilotStartError, ServerRequestError } from "narrarium-engine";
import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { describeAutopilotError } from "@/autopilot/runtime";

const DETAIL = "the brainstormer.md profile cannot be read";

beforeAll(async () => {
  await loadAutopilotTranslations();
});

describe("a start refused because the book has no description and its overview cannot be prepared", () => {
  it.each(["en", "it"])("is explained in %s with the engine's reason, whichever host refused it", async (language) => {
    await i18n.changeLanguage(language);
    const expected = i18n.t("autopilot.errors.noDescription", { detail: DETAIL });
    expect(expected).not.toBe("autopilot.errors.noDescription");
    expect(expected).toContain(DETAIL);
    // The browser's engine throws the typed error; the personal server answers 409 with the same code.
    expect(describeAutopilotError(new AutopilotStartError("no_description", DETAIL))).toBe(expected);
    expect(describeAutopilotError(new ServerRequestError(DETAIL, 409, "no_description"))).toBe(expected);
  });

  it("leaves a request the engine refused for another reason in the engine's words", async () => {
    await i18n.changeLanguage("en");
    expect(describeAutopilotError(new AutopilotStartError("invalid_request", "There is no editorial run run-1 in the book."))).toBe("There is no editorial run run-1 in the book.");
  });
});
