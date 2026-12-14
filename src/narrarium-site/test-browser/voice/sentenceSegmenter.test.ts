import { describe, expect, it } from "vitest";
import { SentenceSegmenter, segmentText, type SegmenterOptions } from "@/assistant/voice/sentenceSegmenter";

const it_: SegmenterOptions = { language: "it" };
const texts = (input: string, options: SegmenterOptions = it_) => segmentText(input, options).map((clip) => clip.text);

describe("quick", () => {
  it("prints", () => {
    expect(JSON.stringify(segmentText("Ciao a tutti. Il dott. Rossi costa 3,5 euro. Vedi https://a.it/x. Poi `code` fine!\n\n```js\nx.y()\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- uno\n- due\n\nFine del **testo** qui.", it_), null, 1)).toBe("");
  });
});
