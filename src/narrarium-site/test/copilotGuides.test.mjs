import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const dir = new URL("../src/content/guides/", import.meta.url);
const read = (name) => readFileSync(new URL(name, dir), "utf8");

test("no guide sends the author to a button that is not there: the Copilot's pill is the entry of Brainstorm", () => {
  for (const name of readdirSync(dir).filter((file) => file.endsWith(".md"))) {
    assert.doesNotMatch(read(name), /orange button|pulsante arancione|bottone arancione/i, `${name} names a button of Brainstorm that does not exist`);
  }
});

test("one name for the mode: Brainstorm, with Brainstormer left to the team member", () => {
  for (const name of ["outline.en.md", "outline.it.md", "ai-router.en.md", "ai-router.it.md", "copilot-tools.en.md", "copilot-tools.it.md"]) {
    assert.doesNotMatch(read(name), /Brainstorming/, `${name} calls the mode by another name`);
  }
});

test("the guides of the Copilot describe its pill, the toggle, the ⓘ, «what can I do», the squads, the packs and the shortcut, in both languages", () => {
  for (const [name, words] of [
    ["copilot-tools.en.md", ["## The Copilot on each page", "The pill", "The ⓘ button", "What can I do here?", "squads", "packs", "**Brainstorm | Copilot**", "remembered for each book", "Ctrl+/"]],
    ["copilot-tools.it.md", ["## Il Copilot in ogni pagina", "Il pulsante", "Il pulsante ⓘ", "Cosa posso fare qui?", "squadre", "pacchetti", "**Brainstorm | Copilot**", "ricordata per ogni libro", "Ctrl+/"]],
    ["outline.en.md", ["**Copilot · Brainstorm**", "remembered for each book"]],
    ["outline.it.md", ["**Copilot · Brainstorm**", "ricordata per ogni libro"]],
  ]) {
    const text = read(name);
    for (const word of words) assert.ok(text.includes(word), `${name}: ${word}`);
  }
});
