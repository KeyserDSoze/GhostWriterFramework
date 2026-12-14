import { describe, expect, it } from "vitest";
import { SentenceSegmenter, segmentText, type Omission, type SegmenterOptions } from "@/assistant/voice/sentenceSegmenter";

const SPLIT_EVERY_SENTENCE = { minChars: 1, firstMinChars: 1 } as const;
const IT: SegmenterOptions = { language: "it", ...SPLIT_EVERY_SENTENCE };
const EN: SegmenterOptions = { language: "en", ...SPLIT_EVERY_SENTENCE };

const texts = (input: string, options: SegmenterOptions) => segmentText(input, options).map((clip) => clip.text);

interface Case {
  name: string;
  input: string;
  options: SegmenterOptions;
  expected: string[];
}

const SENTENCES: Case[] = [
  { name: "plain sentences", input: "Prima frase. Seconda frase! Terza frase?", options: IT, expected: ["Prima frase.", "Seconda frase!", "Terza frase?"] },
  { name: "italian decimal with comma", input: "Costa 3,5 euro. Poi vado.", options: IT, expected: ["Costa 3,5 euro.", "Poi vado."] },
  { name: "decimal with a dot", input: "Vale 3.5 punti. Fine.", options: EN, expected: ["Vale 3.5 punti.", "Fine."] },
  { name: "thousands", input: "Sono 1.200,50 euro. Basta.", options: IT, expected: ["Sono 1.200,50 euro.", "Basta."] },
  { name: "version number", input: "Usa la versione 3.1.2 adesso. Grazie.", options: EN, expected: ["Usa la versione 3.1.2 adesso.", "Grazie."] },
  { name: "file name", input: "Apri file.md ora. Poi chiudi.", options: IT, expected: ["Apri file.md ora.", "Poi chiudi."] },
  { name: "it title", input: "Il sig. Rossi e il dott. Bianchi arrivano. Anche la prof.ssa Verdi.", options: IT, expected: ["Il sig. Rossi e il dott. Bianchi arrivano.", "Anche la prof.ssa Verdi."] },
  { name: "it ecc. in the middle", input: "Mele, pere, ecc. sono frutta. Fine.", options: IT, expected: ["Mele, pere, ecc. sono frutta.", "Fine."] },
  { name: "it ecc. closing a sentence", input: "Mele, pere, ecc. Poi vado via.", options: IT, expected: ["Mele, pere, ecc.", "Poi vado via."] },
  { name: "it p.es.", input: "Alcuni casi, p.es. questo, sono rari. Ok.", options: IT, expected: ["Alcuni casi, p.es. questo, sono rari.", "Ok."] },
  { name: "it es. and cap. with a number", input: "Vedi es. 4 e cap. 3 per i dettagli. Ok.", options: IT, expected: ["Vedi es. 4 e cap. 3 per i dettagli.", "Ok."] },
  { name: "it a number abbreviation is a stop when a capital follows", input: "Ho letto il cap. Poi ho dormito.", options: IT, expected: ["Ho letto il cap.", "Poi ho dormito."] },
  { name: "en titles", input: "Mr. Smith met Mrs. Jones and Dr. Who. They left.", options: EN, expected: ["Mr. Smith met Mrs. Jones and Dr. Who.", "They left."] },
  { name: "en e.g. and i.e.", input: "Use tools, e.g. a hammer, i.e. something heavy. Done.", options: EN, expected: ["Use tools, e.g. a hammer, i.e. something heavy.", "Done."] },
  { name: "en vs.", input: "Cats vs. dogs is old news. Next.", options: EN, expected: ["Cats vs. dogs is old news.", "Next."] },
  { name: "en No. before a number", input: "See No. 5 for more. I said no. Then I left.", options: EN, expected: ["See No. 5 for more.", "I said no.", "Then I left."] },
  { name: "en etc.", input: "Apples, pears, etc. are fruit. Right.", options: EN, expected: ["Apples, pears, etc. are fruit.", "Right."] },
  { name: "initials", input: "Scrisse J. K. Rowling. Poi smise.", options: EN, expected: ["Scrisse J. K. Rowling.", "Poi smise."] },
  { name: "dotted acronym", input: "Vive negli U.S.A. da anni. Bene.", options: IT, expected: ["Vive negli U.S.A. da anni.", "Bene."] },
  { name: "ellipsis then a capital is a stop", input: "Non so… Forse sì. Boh.", options: IT, expected: ["Non so…", "Forse sì.", "Boh."] },
  { name: "ellipsis then lower case continues", input: "Non so… forse sì. Boh.", options: IT, expected: ["Non so… forse sì.", "Boh."] },
  { name: "three dots then lower case continues", input: "Wait... maybe not. Ok.", options: EN, expected: ["Wait... maybe not.", "Ok."] },
  { name: "question and exclamation runs", input: "Davvero?! Sì!! Certo.", options: IT, expected: ["Davvero?!", "Sì!!", "Certo."] },
  { name: "semicolons and colons are not stops", input: "Prima; poi: dopo. Fine.", options: IT, expected: ["Prima; poi: dopo.", "Fine."] },
  { name: "guillemets keep the dialogue together", input: "Disse: «Vieni qui. Subito.» Poi uscì.", options: IT, expected: ["Disse: «Vieni qui. Subito.»", "Poi uscì."] },
  { name: "closing quote then a lower-case tag continues", input: "«Vieni.» disse lei. Poi uscì.", options: IT, expected: ["«Vieni.» disse lei.", "Poi uscì."] },
  { name: "closing quote then a capital is a stop", input: "Disse «ciao.» Lui rispose.", options: IT, expected: ["Disse «ciao.»", "Lui rispose."] },
  { name: "straight quotes", input: 'He said "Go. Now." Then he ran.', options: EN, expected: ['He said "Go. Now."', "Then he ran."] },
  { name: "curly quotes", input: "She said “Go. Now.” Then she ran.", options: EN, expected: ["She said “Go. Now.”", "Then she ran."] },
  { name: "apostrophes are not quotes", input: "L'amico dell'altro arriva. Ciao.", options: IT, expected: ["L'amico dell'altro arriva.", "Ciao."] },
  { name: "no final stop", input: "Una frase senza punto", options: IT, expected: ["Una frase senza punto"] },
  { name: "text ending with a stop is complete at flush", input: "Fine.", options: IT, expected: ["Fine."] },
  { name: "whitespace is collapsed", input: "  Uno   due \t tre.\n\n\nQuattro.  ", options: IT, expected: ["Uno due tre.", "Quattro."] },
  { name: "empty", input: "", options: IT, expected: [] },
  { name: "only blanks", input: " \n \n", options: IT, expected: [] },
];

const MARKDOWN: Case[] = [
  { name: "emphasis, strike and headers", input: "# Titolo\nUn **grassetto** e _corsivo_ e ~~via~~ ok.", options: IT, expected: ["Titolo", "Un grassetto e corsivo e via ok."] },
  { name: "snake_case keeps its underscores", input: "Il campo is_done vale vero.", options: EN, expected: ["Il campo is_done vale vero."] },
  { name: "inline code becomes text", input: "Chiama `run()` adesso.", options: EN, expected: ["Chiama run() adesso."] },
  { name: "double backtick code", input: "Chiama ``a`b`` adesso.", options: EN, expected: ["Chiama a`b adesso."] },
  { name: "links keep their label", input: "Leggi [il capitolo](https://x.it/c) ora. Poi [uno](a) e ![img](b).", options: IT, expected: ["Leggi il capitolo ora.", "Poi uno e img."] },
  { name: "bare urls are dropped", input: "Vai su https://example.com/a?b=1 per info.", options: IT, expected: ["Vai su per info."] },
  { name: "a url before a stop keeps the stop", input: "Vedi www.example.com. Poi basta.", options: IT, expected: ["Vedi.", "Poi basta."] },
  { name: "a url in brackets", input: "Vedi (https://a.it/b). Poi.", options: IT, expected: ["Vedi.", "Poi."] },
  { name: "html tags are stripped", input: "Un <b>testo</b> <br/> qui.", options: IT, expected: ["Un testo qui."] },
  { name: "an angle bracket that is not a tag", input: "Se a < b allora vale.", options: IT, expected: ["Se a < b allora vale."] },
  { name: "an autolink", input: "Vedi <https://a.it/x> ora.", options: IT, expected: ["Vedi ora."] },
  { name: "escaped markdown", input: "Un \\*asterisco\\* qui.", options: IT, expected: ["Un *asterisco* qui."] },
  { name: "horizontal rules are dropped", input: "Sopra.\n\n---\n\nSotto.", options: IT, expected: ["Sopra.", "Sotto."] },
  { name: "emoji are skipped", input: "Ottimo 🎉 lavoro 👍🏽 davvero.", options: IT, expected: ["Ottimo lavoro davvero."] },
  { name: "emoji can be kept", input: "Ottimo 🎉 lavoro.", options: { ...IT, emoji: "say" }, expected: ["Ottimo 🎉 lavoro."] },
  { name: "unterminated code span is literal", input: "Un `tick che non chiude mai.", options: IT, expected: ["Un tick che non chiude mai."] },
  { name: "unterminated link bracket is literal", input: "Vedi [nota senza fine ok.", options: IT, expected: ["Vedi nota senza fine ok."] },
  { name: "bullet list items are separate", input: "Ecco:\n- uno\n- due\n* tre\n+ quattro", options: IT, expected: ["Ecco:", "uno", "due", "tre", "quattro"] },
  { name: "ordered list items", input: "Passi:\n1. apri\n2) chiudi\n10. salva", options: IT, expected: ["Passi:", "apri", "chiudi", "salva"] },
  { name: "a number with a dot is not a list", input: "3.5 è il voto.", options: IT, expected: ["3.5 è il voto."] },
  { name: "block quotes", input: "> Citazione qui.\n> Seconda riga.\n\nDopo.", options: IT, expected: ["Citazione qui.", "Seconda riga.", "Dopo."] },
  { name: "wrapped lines are one paragraph", input: "Una frase che va\na capo e continua.", options: IT, expected: ["Una frase che va a capo e continua."] },
  { name: "crlf", input: "Uno.\r\nDue.\r\n", options: IT, expected: ["Uno.", "Due."] },
  { name: "headings of every level", input: "## Due\n### Tre\nTesto.", options: IT, expected: ["Due", "Tre", "Testo."] },
  { name: "a hashtag is not a heading", input: "#idea buona.", options: IT, expected: ["#idea buona."] },
  { name: "a lone marker line", input: "-\nTesto.", options: IT, expected: ["- Testo."] },
];

const sorted = (items: Omission[]) => [...items].sort();

describe("sentence segmenter: sentences", () => {
  it.each(SENTENCES)("$name", ({ input, options, expected }) => {
    expect(texts(input, options)).toEqual(expected);
  });
});

describe("sentence segmenter: markdown", () => {
  it.each(MARKDOWN)("$name", ({ input, options, expected }) => {
    expect(texts(input, options)).toEqual(expected);
  });

  it("never speaks a fenced code block and says it was omitted", () => {
    const clips = segmentText("Ecco il codice:\n```ts\nconst a = 1.5;\nfoo();\n```\nFatto, funziona.", IT);
    expect(clips.map((clip) => clip.text)).toEqual(["Ecco il codice:", "Fatto, funziona."]);
    expect(clips[1].omitted).toEqual(["code"]);
    expect(JSON.stringify(clips)).not.toContain("const");
  });

  it("handles a tilde fence, a longer closing fence and an inner shorter fence", () => {
    const clips = segmentText("Prima.\n~~~\nx\n~~~\nPoi.\n````\n```\nancora codice\n```\n````\nDopo.", IT);
    expect(clips.map((clip) => clip.text)).toEqual(["Prima.", "Poi.", "Dopo."]);
    expect(clips.flatMap((clip) => clip.omitted)).toEqual(["code", "code"]);
  });

  it("a one-line fence does not swallow the text that follows", () => {
    expect(texts("```a```\nTesto dopo.", IT)).toEqual(["Testo dopo."]);
  });

  it("an unclosed fence drops the rest and reports the code once", () => {
    const clips = segmentText("Prima.\n```\nnon chiude mai\ne ancora", IT);
    expect(clips.map((clip) => clip.text)).toEqual(["Prima.", ""]);
    expect(clips[1].omitted).toEqual(["code"]);
  });

  it("a block of code on its own is reported as an empty clip", () => {
    const clips = segmentText("```\nx\n```", IT);
    expect(clips).toEqual([{ text: "", omitted: ["code"] }]);
  });

  it("a table is dropped and reported once for the whole table", () => {
    const clips = segmentText("Ecco i dati.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n\nFinito qui.", IT);
    expect(clips.map((clip) => clip.text)).toEqual(["Ecco i dati.", "Finito qui."]);
    expect(clips[1].omitted).toEqual(["table"]);
  });

  it("two tables are reported twice", () => {
    const clips = segmentText("| a |\n\nMezzo qui.\n\n| b |", IT);
    expect(clips.flatMap((clip) => clip.omitted)).toEqual(["table", "table"]);
  });

  it("table cells are never spoken", () => {
    expect(JSON.stringify(segmentText("| nome | età |\n|---|---|\n| Anna | 30 |", IT))).not.toMatch(/Anna|nome|30/);
  });

  it("links are reported on the clip that lost them, not on the first one", () => {
    const clips = segmentText("Prima frase lunga abbastanza. Seconda con https://a.it/x dentro. Terza.", IT);
    expect(clips.map((clip) => clip.omitted)).toEqual([[], ["link"], []]);
  });

  it("the same omission twice in a clip is reported once", () => {
    const clips = segmentText("Vedi https://a.it e https://b.it qui.", IT);
    expect(sorted(clips[0].omitted)).toEqual(["link"]);
  });

  it("an omission before a hard break goes to the next spoken clip", () => {
    const clips = segmentText("Sopra qui.\n\n```\nx\n```\n\nSotto qui.", { language: "it" });
    expect(clips).toEqual([{ text: "Sopra qui.", omitted: [] }, { text: "Sotto qui.", omitted: ["code"] }]);
  });
});

describe("sentence segmenter: clip size rules", () => {
  it("merges a short sentence with the next one", () => {
    expect(texts("Sì. Ho trovato il capitolo che cercavi.", { language: "it" })).toEqual(["Sì. Ho trovato il capitolo che cercavi."]);
  });

  it("the first clip may be short (12) but later clips wait for 20", () => {
    const clips = texts("Va bene, ok. Ci sono. Un'altra frase ancora più lunga. Fine.", { language: "it" });
    expect(clips).toEqual(["Va bene, ok.", "Ci sono. Un'altra frase ancora più lunga.", "Fine."]);
  });

  it("a short sentence at a paragraph break is not held back", () => {
    expect(texts("Sì.\n\nOk.", { language: "it" })).toEqual(["Sì.", "Ok."]);
  });

  it("does not merge past the maximum", () => {
    const a = "a".repeat(15);
    expect(texts(`${a}. ${a}. ${a}.`, { language: "it", minChars: 20, firstMinChars: 20, maxChars: 40 })).toEqual([`${a}. ${a}.`, `${a}.`]);
    expect(texts(`${a}. ${a}. ${a}.`, { language: "it", minChars: 30, firstMinChars: 30, maxChars: 40 })).toEqual([`${a}. ${a}.`, `${a}.`]);
    expect(texts(`${a}. ${a}.`, { language: "it", minChars: 30, firstMinChars: 30, maxChars: 20 })).toEqual([`${a}.`, `${a}.`]);
  });

  it("cuts a very long sentence at a comma, then a space, never mid-word", () => {
    const sentence = "uno due tre quattro cinque, sei sette otto nove dieci undici dodici tredici quattordici quindici sedici diciassette.";
    const clips = texts(sentence, { language: "it", minChars: 1, firstMinChars: 1, maxChars: 40 });
    expect(clips.join(" ")).toBe(sentence);
    for (const clip of clips) expect(clip.length).toBeLessThanOrEqual(40);
    expect(clips[0]).toBe("uno due tre quattro cinque, sei sette");
    for (const word of sentence.replace(/[.,]/g, "").split(" ")) expect(clips.join(" ")).toContain(word);
  });

  it("cuts exactly at the cap when the next character is a space", () => {
    const clips = texts("abcde fghij klmno pqrst", { language: "it", minChars: 1, firstMinChars: 1, maxChars: 11 });
    expect(clips).toEqual(["abcde fghij", "klmno pqrst"]);
  });

  it("cuts after a dash used as a parenthesis", () => {
    const clips = texts("alpha beta gamma — delta epsilon zeta eta theta iota", { language: "it", minChars: 1, firstMinChars: 1, maxChars: 20 });
    expect(clips[0]).toBe("alpha beta gamma —");
  });

  it("keeps the punctuation it cuts at when no space follows it", () => {
    expect(texts("abcdef;ghijklmnop", { language: "it", minChars: 1, firstMinChars: 1, maxChars: 10 })).toEqual(["abcdef;", "ghijklmnop"]);
  });

  it("a word longer than the cap is cut hard", () => {
    const clips = texts("x".repeat(25), { language: "it", minChars: 1, firstMinChars: 1, maxChars: 10 });
    expect(clips).toEqual(["x".repeat(10), "x".repeat(10), "x".repeat(5)]);
  });

  it("a quoted sentence longer than the cap is cut anyway", () => {
    const clips = texts(`«${"parola ".repeat(20)}fine.»`, { language: "it", minChars: 1, firstMinChars: 1, maxChars: 50 });
    for (const clip of clips) expect(clip.length).toBeLessThanOrEqual(50);
    expect(clips.length).toBeGreaterThan(2);
  });

  it("an unbalanced straight quote blocks stops until the cap or the end", () => {
    expect(texts('Disse "ciao. Poi andò via. Fine.', IT)).toEqual(['Disse "ciao. Poi andò via. Fine.']);
  });
});

describe("sentence segmenter: streaming", () => {
  it("holds a stop at the very end of the buffer until it knows what follows", () => {
    const segmenter = new SentenceSegmenter(IT);
    expect(segmenter.push("Vale 3.")).toEqual([]);
    expect(segmenter.push("5 punti. Poi altro")).toEqual([{ text: "Vale 3.5 punti.", omitted: [] }]);
  });

  it("emits a sentence once the next word is complete (the last word of a chunk is always held back)", () => {
    const segmenter = new SentenceSegmenter(IT);
    expect(segmenter.push("Ciao a tutti.")).toEqual([]);
    expect(segmenter.push(" Poi")).toEqual([]);
    expect(segmenter.push(" ")).toEqual([{ text: "Ciao a tutti.", omitted: [] }]);
    expect(segmenter.flush()).toEqual([{ text: "Poi", omitted: [] }]);
  });

  it("waits for a capital after an ellipsis", () => {
    const segmenter = new SentenceSegmenter(IT);
    expect(segmenter.push("Non so… ")).toEqual([]);
    expect(segmenter.push("forse")).toEqual([]);
    expect(segmenter.flush().map((clip) => clip.text)).toEqual(["Non so… forse"]);
  });

  it("flush on an empty segmenter is empty and the segmenter can be reused", () => {
    const segmenter = new SentenceSegmenter(IT);
    expect(segmenter.flush()).toEqual([]);
    expect([...segmenter.push("Uno. Due"), ...segmenter.flush()].map((clip) => clip.text)).toEqual(["Uno.", "Due"]);
    expect(segmenter.push("Tre.")).toEqual([]);
    expect(segmenter.flush()).toEqual([{ text: "Tre.", omitted: [] }]);
  });

  it("a streamed link is not spoken half-way", () => {
    const segmenter = new SentenceSegmenter(IT);
    const clips = [...segmenter.push("Leggi [il capi"), ...segmenter.push("tolo](https://x.it/ab"), ...segmenter.push("c) ora. Fine."), ...segmenter.flush()];
    expect(clips.map((clip) => clip.text)).toEqual(["Leggi il capitolo ora.", "Fine."]);
  });
});

// The streaming invariant: any chunking of a text gives exactly the clips of the whole text.
const CORPUS: string[] = [
  "Prima frase. Seconda frase! Terza frase? Quarta… e ancora.",
  "Il dott. Rossi e la sig.ra Bianchi spendono 3,5 euro (ca. 4 dollari) per es. un caffè, ecc. Poi vanno via. Cap. 3 è bello. Vedi pag. 12, p.es. questo. Ok.",
  "Mr. Smith vs. Dr. Jones, e.g. in No. 5; i.e. the end... maybe not. J. K. Rowling wrote it. Apples, etc. Then. Done!",
  "Disse: «Vieni qui. Subito.» «Sì.» rispose lei. Poi \"uscì. Davvero.\" Fine. “Ok. Ora.” Via.",
  "# Titolo\n\nUn **grassetto** e _corsivo_ con `codice()` e [un link](https://a.it/b?c=d) e https://example.com/x. Poi www.a.it, e <b>tag</b>.\n\n- uno\n- due. Ancora\n1. tre\n\n> citazione. Qui\n\nFine.",
  "Prima.\n```ts\nconst a = 1.5;\nfoo('x. y');\n```\nDopo il codice.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nDopo la tabella, tutto ok. ~~~\nancora codice\n~~~\nFine.",
  "Una frase molto molto lunga che supera il limite di duecentottanta caratteri e quindi viene tagliata in più parti senza spezzare le parole, perché altrimenti il sintetizzatore vocale leggerebbe un blocco troppo grande, e questo non va bene per la latenza del primo suono, né per l'interruzione; quindi la tagliamo. Poi continua con altre parole.",
  "Ottimo 🎉 lavoro 👍🏽 davvero ❤️. Vale 1.200,50 euro, versione 3.1.2, file.md e a_b_c. Un `tick aperto che non chiude mai e continua, continua. Poi ancora [nota senza fine e altro. Fine <non tag.",
  "Righe\nandate a\ncapo senza punto\n\n\n---\n\n***\nFine... ma no!!! Davvero?! Sì…",
];

function chunked(text: string, sizes: number[]): string[] {
  const chunks: string[] = [];
  let index = 0;
  let step = 0;
  while (index < text.length) {
    const size = sizes[step % sizes.length];
    chunks.push(text.slice(index, index + size));
    index += size;
    step += 1;
  }
  return chunks;
}

function stream(chunks: string[], options: SegmenterOptions) {
  const segmenter = new SentenceSegmenter(options);
  const clips = chunks.flatMap((chunk) => segmenter.push(chunk));
  return [...clips, ...segmenter.flush()];
}

function mulberry(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("sentence segmenter: streaming gives the same clips as the whole text", () => {
  const optionSets: Array<[string, SegmenterOptions]> = [
    ["it default", { language: "it" }],
    ["en default", { language: "en" }],
    ["it every sentence", IT],
    ["en small cap", { language: "en", minChars: 10, firstMinChars: 5, maxChars: 60 }],
  ];
  for (const [label, options] of optionSets) {
    CORPUS.forEach((text, index) => {
      it(`${label} / text ${index}: a split at every possible boundary`, () => {
        const whole = segmentText(text, options);
        for (let cut = 0; cut <= text.length; cut += 1) {
          expect(stream([text.slice(0, cut), text.slice(cut)], options)).toEqual(whole);
        }
      });

      it(`${label} / text ${index}: one character at a time and chunks of 2, 3, 7`, () => {
        const whole = segmentText(text, options);
        for (const size of [1, 2, 3, 7, 29]) expect(stream(chunked(text, [size]), options)).toEqual(whole);
      });

      it(`${label} / text ${index}: 40 random chunkings`, () => {
        const whole = segmentText(text, options);
        const random = mulberry(index * 7919 + label.length);
        for (let round = 0; round < 40; round += 1) {
          const sizes = Array.from({ length: 12 }, () => 1 + Math.floor(random() * 25));
          expect(stream(chunked(text, sizes), options)).toEqual(whole);
        }
      });
    });
  }

  it("does not lose or invent words: the spoken text is the cleaned text", () => {
    const text = "Una frase. Un'altra frase, con dei numeri 3,5 e 1.200. Fine del discorso";
    const spoken = segmentText(text, { language: "it" }).map((clip) => clip.text).join(" ");
    expect(spoken).toBe(text);
  });

  it("clips never exceed the cap and are never empty unless they carry an omission", () => {
    for (const text of CORPUS) {
      for (const clip of segmentText(text, { language: "it", maxChars: 80 })) {
        expect(clip.text.length).toBeLessThanOrEqual(80);
        if (clip.text === "") expect(clip.omitted.length).toBeGreaterThan(0);
        expect(clip.text).toBe(clip.text.trim());
      }
    }
  });
});
