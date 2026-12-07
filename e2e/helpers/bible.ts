import { engineModule, type SeedBook } from "./autopilot";

const document = (frontmatter: string, body = "") => `---\n${frontmatter}\n---\n\n${body}\n`;

/** A book of 37 chapters with a Bible that has a little of everything: a constitution, themes and rules, a log of decisions and questions, findings, a timeline, threads, guidelines and a secret. */
export async function bibleBook(book: { id: string; repo: string; name: string }): Promise<SeedBook> {
  const engine = await engineModule("index.js");
  const { seedBookFiles } = await engineModule("testing/index.js");
  const { serializeOutlineBook, serializeOutlineChapter, wholeDesignPatch, serializeBibleThemes, serializeBibleWorld, captureDecision, proposeVisionItems, setVisionItemStatus } = engine;
  const now = new Date("2026-11-28T08:00:00.000Z");
  const files: Record<string, string> = { ...seedBookFiles({ title: book.name }) };
  files["outline/book.md"] = serializeOutlineBook({ body: "A harbor town built on glass hides a lie that the tide will tell.", origin: "author" });
  for (let number = 1; number <= 37; number += 1) {
    const title = `Chapter ${number} of the tide`;
    const design = number <= 12
      ? { goal: `Goal of chapter ${number}`, pov: ["Mara Voss"], characters: ["Mara Voss", number % 2 ? "Elio Marr" : "Tam Keeper"], setting: number % 3 ? "The Harbour" : "The Lighthouse", time: `1348-03-${String(10 + number).padStart(2, "0")}`, events: [`Event ${number}`], ending: `Ending ${number}`, ...(number === 2 ? { reveals: ["secret:the-wreck"] } : {}) }
      : {};
    files[`outline/chapters/${String(number).padStart(3, "0")}.md`] = serializeOutlineChapter({ number, title, body: `${title}: what happens.`, design: wholeDesignPatch(design), origin: "author" });
  }
  files["secrets/the-wreck.md"] = document("type: secret\nid: secret:the-wreck\ntitle: The wreck of the Aurora\nreveal_in: chapter:004\nholders: [character:keeper]", "The keeper scuttled the Aurora himself, to hide the smuggled silver.");
  files["secrets/the-letter.md"] = document("type: secret\nid: secret:the-letter\ntitle: Who wrote the letter\nholders: [character:elio-marr]", "Elio wrote it to himself.");
  for (const [slug, name] of [["mara-voss", "Mara Voss"], ["elio-marr", "Elio Marr"], ["tam-keeper", "Tam Keeper"], ["nell-ash", "Nell Ash"]]) files[`characters/${slug}.md`] = document(`type: character\nid: character:${slug}\nname: ${name}\nstory_role: ${slug === "mara-voss" ? "protagonist" : "ally"}`, `# ${name}\n\n${name} lives by the harbour.`);
  for (const [slug, name] of [["lighthouse", "The Lighthouse"], ["harbour", "The Harbour"], ["glass-pier", "The Glass Pier"]]) files[`locations/${slug}.md`] = document(`type: location\nid: location:${slug}\nname: ${name}`, `# ${name}\n\nA place.`);
  files["factions/wardens.md"] = document("type: faction\nid: faction:wardens\nname: The Wardens", "# The Wardens\n\nThey keep the lamps.");
  files["items/lamp.md"] = document("type: item\nid: item:lamp\nname: The keeper's lamp", "# The keeper's lamp\n\nIt never goes out.");
  for (const [slug, title, date, chapter] of [["storm", "The great storm", "1348-03-15", 2], ["wreck", "The Aurora sinks", "1348-02-01", 4], ["letter", "The letter arrives", "1348-03-20", 9]] as const) files[`timelines/events/${slug}.md`] = document(`type: timeline-event\nid: timeline-event:${slug}\ntitle: ${title}\ndate: ${date}\nreveal_in: chapter:${String(chapter).padStart(3, "0")}\nparticipants: [Elio Marr]`, `${title}.`);
  files["guidelines/voice.md"] = document("type: guideline\nid: guideline:voice\ntitle: Voice", "Short sentences. Salt and glass. Never explain the tide.");
  files["guidelines/dialogue.md"] = document("type: guideline\nid: guideline:dialogue\ntitle: Dialogue", "People never say what they mean.");
  files["bible/threads.md"] = document("type: bible\nid: bible:threads\nschema_version: 2\nthreads:\n  - id: t-001\n    title: The keeper's lamp\n    status: open\n    points:\n      - { id: p-lamp000002, role: setup, target: \"chapter:2\" }");
  files["bible/themes.md"] = serializeBibleThemes({ themes: ["Memory is a tide", "Glass remembers", "Loyalty against truth"], tone: "Quiet, salt-bitten, slow dread", audience: "Adults who read literary mysteries" });
  files["bible/world.md"] = serializeBibleWorld({ rules: ["Glass remembers every voice spoken near it", "Nobody leaves the island in winter", "The lamp must never go out", "No magic is explained", "The tide tells no lies"] });
  const proposed = proposeVisionItems(null, [
    { section: "experience", text: "The reader should feel the island's cold before they understand it." },
    { section: "identity", text: "A mystery about memory, not about who did it." },
    { section: "messages_primary", text: "Truth costs the people who tell it." },
    { section: "boundaries", text: "No graphic violence on the page." },
    { section: "avoid", text: "No twist that cancels the first half." },
    { section: "principles", text: "Every reveal is paid for by a clue two chapters earlier." },
    { section: "principles", text: "Let the lamp carry the grief, never the narrator." },
  ], "director", now) as { content: string };
  let vision = proposed.content;
  for (const id of ["v-001", "v-002", "v-003", "v-004"]) vision = setVisionItemStatus(vision, id, "author", { by: "author" }, now);
  vision = setVisionItemStatus(vision, "v-005", "locked", { by: "author" }, now);
  files["bible/vision.md"] = vision;
  let log: string | null = null;
  const decisions = ["Elio is the keeper's son.", "Mara leaves in the end.", "The lamp is never explained.", "Chapter 9 stays a letter.", "No flashbacks before chapter 10.", "The Wardens never appear on the page.", "Tam is Mara's cousin.", "The wreck is told only by Tam.", "First person stays Mara's.", "The pier is glass, not stone.", "Winter ends the book.", "No chapter ends in a question.", "Elio never lies aloud.", "The storm is in chapter 2.", "The silver is never found.", "Nell is introduced late.", "The harbour has no church.", "Dialogue is never in dialect.", "The letter is signed.", "Mara keeps a ledger."];
  decisions.forEach((decision, index) => {
    const captured = captureDecision(log, { decision, reason: index % 3 === 0 ? "The second act depends on it." : "", chapters: index % 4 === 0 ? [index + 1] : [], by: "author", status: index < 7 ? "locked" : "open" }, now) as { content: string };
    log = captured.content;
  });
  log = (log as string).replace(/\n---\n/, "\nquestions:\n  - { id: q-001, question: Who sent the letter?, by: director, date: 2026-11-27 }\n  - { id: q-002, question: Does Nell know about the wreck?, by: autopilot, date: 2026-11-27 }\n  - { id: q-003, question: Is the keeper alive at the end?, by: copilot, date: 2026-11-28 }\n  - { id: q-004, question: Where did the silver go?, by: director, date: 2026-11-20, status: answered, answer: Under the lighthouse. }\n---\n");
  files["bible/decisions.md"] = log;
  files["chapters/002-the-pier/chapter.md"] = document("type: chapter\nid: chapter:002-the-pier\nnumber: 2\ntitle: The pier", "# The pier");
  files["chapters/002-the-pier/001-dinner.md"] = document("type: paragraph\nid: paragraph:002-the-pier:001-dinner\nchapter: chapter:002-the-pier\nnumber: 1\ntitle: Dinner", "Tam said it plainly. The keeper scuttled the Aurora himself, to hide the smuggled silver.");
  return { ...book, files };
}
