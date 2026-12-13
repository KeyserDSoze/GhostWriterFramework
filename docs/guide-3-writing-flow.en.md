# Writing flow

> From script to final paragraph, with ghostwriters and editing tools.

## The three stages: Script → Draft → Final

Each paragraph can go through three stages:

1. **Script** — the scene's blueprint. A visual editor with nestable blocks: sections, dialogues (with lines, actions, emotions), secrets, and references to characters, locations, items, factions, events. Curly braces `{ }` are containers, square brackets `[ ]` are elements. You don't write the syntax by hand: you build it with buttons.
2. **Draft** — the first prose, generated from the script with AI or written by hand.
3. **Final** — the definitive paragraph, polished from the draft.

They are all connected: from the script you generate/regenerate the draft; from the draft you generate the final; and you can also build the script starting from the draft or the existing paragraph. The chapter's "Scripts" and "Drafts" pages show every paragraph with its state.

## Ghostwriters

A **ghostwriter** is a writer with their own style (tone, voice, rhythm, vocabulary, influences, what to avoid, etc.). You create them in the book's Ghostwriter section and they are saved in the repository.

- Every book has a selected **default ghostwriter**, created automatically when missing.
- The ghostwriter profile is the single prose contract and includes writing style and punctuation rules.
- You can pick a ghostwriter when you generate script/draft/final; it ends up in the file's metadata.
- The style can also have a **per-chapter** exception.

## Improve and Synonym

While writing prose (paragraph, draft, canon sheet):

- **Improve**: select a part (or nothing for the whole text) → a preview opens with an old/new diff. You can **Regenerate** or **Apply**. It always gets context: book summary, chapter summary (if any), the text, and the style/ghostwriter.
- **Synonym**: select 1-3 words → it suggests **3 alternatives**. Pick one or ask for **3 more** (excluding the ones already seen). It preserves the spaces around the word.

## The text menu (right-click / selection)

The menu is available **everywhere on the site**:

- **Desktop**: right-click. On an editable field you get Select all, Copy, Cut, Paste, Special paste (plus Improve/Synonym if it's a prose editor). On non-editable selected text you get Copy and Special paste.
- **Mobile**: select text normally; a small wand button appears near the selection; tap it to open the menu. (No long-press, so the native selection stays intact.)

**Special paste**: keeps a history of the last 20 copies/cuts made in the site (also saved to Drive), so you can re-paste something you copied earlier.

## The Copilot on each page

Every page has its own scope: the line above the box says what the Copilot is working on, the **ⓘ** button lists what it can do on the page (and **What can I do here?** answers at once, with no model and no cost), and **Ctrl+/** (or **⌘/**) opens the Copilot or puts the focus in its box. Where a page has its own tools (the team and its **squads**, the canon entries, the chapter, the Synopsis and the Bible, annotations, research files, the book's settings), every change is a proposal you review, apply and can undo; the other pages are read or explained, or run through a card that asks first. On the Planning pages the Copilot is **Copilot · Brainstorm**, with a **Brainstorm | Copilot** switch remembered for each book. Brainstormer is the team member; Brainstorm is the mode. The in-app guides *Copilot, Fantasmino and tools* and *The Synopsis* describe it in full.

## Copilot and voice

- The **Copilot** is the assistant: it knows the page context (book/chapter/paragraph) and can create, edit, summarize, search, handle branches, etc. It replies in the app's language.
- **How full a chat is**: next to Send, a ring shows how much of the model's context window the next message takes (hover or focus it for the numbers; press it to see what the message carries part by part, the share a provider may serve from its cache, and what it costs). When the next message would reach 90% of the window the chat compacts by itself: the older part of the conversation is summarised and the requests carry the summary and the recent messages, while every message stays in the chat. A marker says how many messages were summarised, shows the summary and lets you undo it for the next message. Type `/compact` to compact now and `/context` to print what the next message carries; the threshold and the switch are in Settings › Tools for Copilot › Context of the chats.
- The **ghost** opens **live voice** mode: you talk and it replies by voice. You can also say "read me chapter 1" and it reads the text.
- Text-to-speech uses the voice set in Settings; when reading the book it reads only the body (not the metadata), unless you ask for the metadata.
