# Books, chapters and paragraphs

The root **book.md** contains book metadata and description. Chapters live under **chapters/<number-slug>/** and every final paragraph is a numbered Markdown file.

## Chapter

A chapter contains chapter metadata, ordered final paragraphs, optional chapter writing-style override, resume and evaluation.

## Paragraph

A paragraph or scene contains frontmatter plus the final prose body. The paragraph page opens in reader mode; switch to Edit to change metadata and prose. Returning to reader mode asks whether to save or discard pending edits.

## Companion files

Paragraphs can have scripts, drafts, evaluations, reader evaluations and image assets. Reorder and deletion operations update managed companion paths.

Drafts live in `drafts/<chapter>/`. A book that still keeps some in an older place inside its chapter folders (`chapters/<chapter>/drafts/`, or `chapters/<chapter>/draft.md`) is told so above its chapters, with how many and where each goes: **Move them** moves them all in one commit, keeping their names (a name already taken gets `-from-chapter-folder` beside the draft that is there, which is never overwritten).

## Editorial files

Besides the text, a book keeps the work around it in folders of its own, so that it travels with the book:

- `scripts/<chapter>/`: the Scripts of the scenes, and `state/script-ledger.md` their ledger;
- `editorial/candidates/synopsis/`, `editorial/candidates/script/` and `editorial/candidates/prose/`: the drafts of the Synopsis and the proposals waiting for your choice;
- `editorial/consolidation/`: what is consolidated or reopened in each environment, with its baselines; `editorial/instructions.md`: your persistent instructions; `editorial/maintenance.yml`: what is left to refresh after a proposal you used;
- `editorial/runs/`: the editorial runs; `editorial/merges/`, `editorial/regenerations/` and `editorial/comparisons/`: the merges, the regenerations and the readers' comparisons;
- `history/`: what a proposal you used replaced (`history/prose/`, `history/scripts/`, `history/drafts/`);
- `provocateurs/`, `guardians/` and `researchers/`: the profiles of the editorial team that the book changed or added;
- `research/`: the research archive.
