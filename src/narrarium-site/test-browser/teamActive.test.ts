import { describe, expect, it } from "vitest";
import { builtinSquads } from "narrarium-engine";
import { teamActive } from "@/team/active";
import { roster } from "./helpers/squadsRoster";

const squads = builtinSquads("en");
const defaults = { design: "builtin-design-complete", scripting: "builtin-scripting-complete", writing: "builtin-writing-complete" } as const;

describe("«Active on this book»", () => {
  it("says who is on for each of the nine members, from the roster and the default squads", () => {
    const active = teamActive({ roster: roster(), squads, defaults });
    expect(Object.keys(active).sort()).toEqual(["auditors", "brainstormer", "director", "evaluation-style", "ghostwriters", "guardians", "provocateurs", "researchers", "simulated-readers"]);
    expect(active.director).toEqual({ key: "director", values: { name: "Nora", score: 8.5 } });
    expect(active.brainstormer).toEqual({ key: "brainstormer", values: { name: "Bruno" } });
    expect(active.ghostwriters).toEqual({ key: "ghostwriters", values: { name: "Dante", count: 2 } });
    expect(active.researchers).toEqual({ key: "researchers", values: { count: 2 } });
    // Four switched on, two of them in the default squads (the Complete squads name the Devil's advocate and the Cliché hunter).
    expect(active.provocateurs).toEqual({ key: "provocateurs", values: { count: 4, used: 2 } });
    expect(active.guardians).toEqual({ key: "guardians", values: { count: 2, used: 2 } });
    expect(active.auditors).toEqual({ key: "auditors", values: { count: 4, used: 4 } });
    expect(active["simulated-readers"]).toEqual({ key: "readers", values: { count: 6, names: "Anna, Marco, Luca", more: "…" } });
  });

  it("counts only the squads that are the default: another default changes what is «in the default squads»", () => {
    const light = teamActive({ roster: roster(), squads, defaults: { design: "builtin-design-light", scripting: "builtin-scripting-light", writing: "builtin-writing-light" } });
    expect(light.provocateurs.values).toEqual({ count: 4, used: 0 });
    expect(light.auditors.values).toEqual({ count: 4, used: 0 });
  });

  it("says plainly what is missing", () => {
    const empty = teamActive({ roster: roster({ director: null, brainstormers: [], ghostwriters: [], provocateurs: [], guardians: [], auditors: [], readers: [], researchers: [] }), squads, defaults });
    expect(empty.ghostwriters.key).toBe("ghostwritersNone");
    expect(empty.provocateurs.key).toBe("provocateursNone");
    expect(empty.brainstormer.key).toBe("brainstormerNone");
    expect(empty.researchers.key).toBe("researchersNone");
    expect(empty["simulated-readers"].key).toBe("readersNone");
    const noBook = teamActive({ roster: roster({ ghostwriters: [{ slug: "a", name: "A", selected: null }] }), squads, defaults });
    expect(noBook.ghostwriters).toEqual({ key: "ghostwritersNoBook", values: { count: 1 } });
    expect(teamActive({ roster: roster({ ghostwriters: [{ slug: "dante", name: "Dante", selected: "book" }] }), squads, defaults }).ghostwriters.key).toBe("ghostwritersAlone");
  });
});
