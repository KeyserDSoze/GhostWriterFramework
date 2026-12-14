import { describe, expect, it } from "vitest";
import {
  DETAILS_ON_SCREEN_KEY,
  SpokenTagReader,
  createFieldDeltaReader,
  fallbackSpoken,
  resolveSpoken,
  turnFieldProgress,
  turnFieldSoFar,
} from "@/assistant/voice/spokenStream";

describe("turnFieldSoFar", () => {
  const json = '{"spoken":"Sto guardando il capitolo tre.","reply":"Ecco\\n\\"il\\" testo \\u00e8 qui","calls":[]}';

  it("reads each field from the growing JSON, in any order", () => {
    expect(turnFieldSoFar(json, "spoken")).toBe("Sto guardando il capitolo tre.");
    expect(turnFieldSoFar(json, "reply")).toBe('Ecco\n"il" testo è qui');
  });

  it("returns what has arrived at every prefix, and the prefix texts only grow", () => {
    let previous = "";
    for (let cut = 0; cut <= json.length; cut += 1) {
      const text = turnFieldSoFar(json.slice(0, cut), "reply");
      expect(text.startsWith(previous)).toBe(true);
      previous = text;
    }
    expect(previous).toBe('Ecco\n"il" testo è qui');
  });

  it("is empty before the field starts", () => {
    expect(turnFieldSoFar('{"spo', "spoken")).toBe("");
    expect(turnFieldProgress('{"spoken":', "spoken")).toEqual({ text: "", complete: false, started: false });
    expect(turnFieldProgress('{"spoken":"', "spoken")).toEqual({ text: "", complete: false, started: true });
  });

  it("says when the field is complete", () => {
    expect(turnFieldProgress('{"spoken":"Ciao"', "spoken")).toEqual({ text: "Ciao", complete: true, started: true });
    expect(turnFieldProgress('{"spoken":"Cia', "spoken")).toEqual({ text: "Cia", complete: false, started: true });
  });

  it("stops at an unfinished escape or unicode escape", () => {
    expect(turnFieldSoFar('{"spoken":"a\\', "spoken")).toBe("a");
    expect(turnFieldSoFar('{"spoken":"a\\u00', "spoken")).toBe("a");
    expect(turnFieldSoFar('{"spoken":"a\\u00e', "spoken")).toBe("a");
    expect(turnFieldSoFar('{"spoken":"a\\u00e8', "spoken")).toBe("aè");
  });

  it("decodes the simple escapes and passes unknown ones through", () => {
    expect(turnFieldSoFar('{"spoken":"a\\tb\\rc\\bd\\fe\\/f\\\\g"}', "spoken")).toBe("a\tb\rc\bd\fe/f\\g");
  });

  it("does not take a quoted field name inside another field's text", () => {
    expect(turnFieldSoFar('{"reply":"dice \\"spoken\\": \\"no\\"","spoken":"sì"}', "spoken")).toBe("sì");
  });

  it("does not hand out half a surrogate pair", () => {
    const smile = "\\ud83d\\ude00";
    expect(turnFieldSoFar(`{"spoken":"a${smile.slice(0, 6)}`, "spoken")).toBe("a");
    expect(turnFieldSoFar(`{"spoken":"a${smile}`, "spoken")).toBe("a😀");
  });

  it("escapes regex characters of the field name", () => {
    expect(turnFieldSoFar('{"a.b":"x","aXb":"y"}', "a.b")).toBe("x");
  });
});

describe("createFieldDeltaReader", () => {
  it("returns only the new text each time and flags the end", () => {
    const reader = createFieldDeltaReader("spoken");
    const full = '{"spoken":"Ciao mondo","reply":"x"}';
    const deltas: string[] = [];
    let complete = false;
    for (let cut = 0; cut <= full.length; cut += 3) {
      const result = reader.read(full.slice(0, cut));
      deltas.push(result.delta);
      complete = complete || result.complete;
    }
    const last = reader.read(full);
    deltas.push(last.delta);
    expect(deltas.join("")).toBe("Ciao mondo");
    expect(complete || last.complete).toBe(true);
  });
});

function readTag(chunks: string[]) {
  const reader = new SpokenTagReader();
  const spoken: string[] = [];
  const written: string[] = [];
  for (const chunk of chunks) {
    const delta = reader.push(chunk);
    spoken.push(delta.spoken);
    written.push(delta.written);
  }
  const tail = reader.finish();
  spoken.push(tail.spoken);
  written.push(tail.written);
  return { spoken: spoken.join(""), written: written.join(""), result: reader.result() };
}

describe("SpokenTagReader", () => {
  const text = "<spoken>Ho trovato due versioni.</spoken>\n\nEcco il testo scritto, con <b>tag</b>.";

  it("splits the block from the written answer and the chat never sees the block", () => {
    const out = readTag([text]);
    expect(out.spoken).toBe("Ho trovato due versioni.");
    expect(out.written).toBe("Ecco il testo scritto, con <b>tag</b>.");
    expect(out.result).toEqual({ spoken: "Ho trovato due versioni.", written: "Ecco il testo scritto, con <b>tag</b>.", hadTag: true });
  });

  it("gives the same result for every split into two chunks and for one character at a time", () => {
    const expected = readTag([text]);
    for (let cut = 0; cut <= text.length; cut += 1) {
      const out = readTag([text.slice(0, cut), text.slice(cut)]);
      expect(out.spoken).toBe(expected.spoken);
      expect(out.written).toBe(expected.written);
    }
    const single = readTag([...text]);
    expect(single.spoken).toBe(expected.spoken);
    expect(single.written).toBe(expected.written);
  });

  it("streams the spoken part as it arrives, holding back only a possible closing tag", () => {
    const reader = new SpokenTagReader();
    expect(reader.push("<spoken>Ciao")).toEqual({ spoken: "Ciao", written: "" });
    expect(reader.push(" a tutti</sp")).toEqual({ spoken: " a tutti", written: "" });
    expect(reader.push("oken>Scritto")).toEqual({ spoken: "", written: "Scritto" });
    expect(reader.push(" ancora")).toEqual({ spoken: "", written: " ancora" });
  });

  it("is case-insensitive and tolerates leading whitespace", () => {
    const out = readTag(["  \n<SPOKEN>Sì.</Spoken> Fine."]);
    expect(out.spoken).toBe("Sì.");
    expect(out.written).toBe("Fine.");
  });

  it("holds the start while it could still become the tag", () => {
    const reader = new SpokenTagReader();
    expect(reader.push("<spo")).toEqual({ spoken: "", written: "" });
    expect(reader.push("ken>Ok</spoken>Fine")).toEqual({ spoken: "Ok", written: "Fine" });
    const other = new SpokenTagReader();
    expect(other.push("<spoon")).toEqual({ spoken: "", written: "<spoon" });
  });

  it("a text without the block is all written, flagged for the fallback", () => {
    const out = readTag(["Ecco la ", "risposta senza blocco."]);
    expect(out.spoken).toBe("");
    expect(out.written).toBe("Ecco la risposta senza blocco.");
    expect(out.result.hadTag).toBe(false);
  });

  it("an unfinished prefix at the end of the stream is released as written text", () => {
    const out = readTag(["<spo"]);
    expect(out.written).toBe("<spo");
    expect(out.result.hadTag).toBe(false);
    expect(readTag(["  "]).written).toBe("  ");
  });

  it("an unclosed block keeps what was said and releases the held tail as spoken", () => {
    const out = readTag(["<spoken>Ciao</sp"]);
    expect(out.spoken).toBe("Ciao</sp");
    expect(out.result.hadTag).toBe(true);
    expect(out.written).toBe("");
  });

  it("finish with nothing held changes nothing", () => {
    const reader = new SpokenTagReader();
    reader.push("<spoken>a</spoken>b");
    expect(reader.finish()).toEqual({ spoken: "", written: "" });
  });
});

describe("fallbackSpoken", () => {
  it("speaks the first two sentences and points to the screen when there is more", () => {
    const reply = "Il capitolo tre è lungo. Ha dodici paragrafi. Il finale è aperto. Fine.";
    expect(fallbackSpoken(reply, { language: "it" })).toEqual({ text: "Il capitolo tre è lungo. Ha dodici paragrafi.", detailsKey: DETAILS_ON_SCREEN_KEY, omitted: [] });
  });

  it("no pointer when everything was read", () => {
    expect(fallbackSpoken("Tutto a posto.", { language: "it" })).toEqual({ text: "Tutto a posto.", detailsKey: null, omitted: [] });
    expect(fallbackSpoken("Uno. Due.", { language: "en" }).detailsKey).toBeNull();
  });

  it("caps the text at 220 characters", () => {
    const long = `${"parola ".repeat(60)}fine. Seconda frase.`;
    const result = fallbackSpoken(long, { language: "it" });
    expect(result.text.length).toBeLessThanOrEqual(220);
    expect(result.detailsKey).toBe(DETAILS_ON_SCREEN_KEY);
  });

  it("does not add a second sentence that would pass the cap", () => {
    const first = `${"a".repeat(150)}.`;
    const second = `${"b".repeat(150)}.`;
    expect(fallbackSpoken(`${first} ${second}`, { language: "it" }).text).toBe(first);
  });

  it("honours custom limits", () => {
    expect(fallbackSpoken("Uno. Due. Tre.", { language: "it", maxSentences: 1 }).text).toBe("Uno.");
    expect(fallbackSpoken("Uno. Due. Tre.", { language: "it", maxSentences: 3 }).text).toBe("Uno. Due. Tre.");
    expect(fallbackSpoken("Una frase abbastanza lunga qui.", { language: "it", maxChars: 12 }).text.length).toBeLessThanOrEqual(12);
  });

  it("never reads code, tables or links, reports them, and points to the screen", () => {
    const reply = "Ecco la tabella.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nx()\n```\nVedi https://x.it/y.";
    const result = fallbackSpoken(reply, { language: "it" });
    expect(result.text).toBe("Ecco la tabella. Vedi.");
    expect(result.omitted.sort()).toEqual(["code", "link", "table"]);
    expect(result.detailsKey).toBe(DETAILS_ON_SCREEN_KEY);
  });

  it("an empty or code-only reply says nothing and has no pointer", () => {
    expect(fallbackSpoken("", { language: "it" })).toEqual({ text: "", detailsKey: null, omitted: [] });
    expect(fallbackSpoken("```\nx\n```", { language: "it" })).toEqual({ text: "", detailsKey: null, omitted: [] });
  });

  it("knows the abbreviations of the language", () => {
    expect(fallbackSpoken("Il dott. Rossi arriva. Poi parla. Fine.", { language: "it" }).text).toBe("Il dott. Rossi arriva. Poi parla.");
    expect(fallbackSpoken("Mr. Smith arrives. Then he talks. End.", { language: "en" }).text).toBe("Mr. Smith arrives. Then he talks.");
  });
});

describe("resolveSpoken", () => {
  it("uses the model's spoken text when there is some", () => {
    expect(resolveSpoken("  Ho finito.  ", "Reply. Lungo.", { language: "it" })).toEqual({ text: "Ho finito.", source: "model", detailsKey: null, omitted: [] });
  });

  it("falls back to the rules when it is missing or empty", () => {
    for (const spoken of [undefined, null, "", "   "]) {
      const result = resolveSpoken(spoken, "Uno. Due. Tre.", { language: "it" });
      expect(result.source).toBe("fallback");
      expect(result.text).toBe("Uno. Due.");
      expect(result.detailsKey).toBe(DETAILS_ON_SCREEN_KEY);
    }
  });
});
