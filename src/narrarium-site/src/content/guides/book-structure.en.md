# Books, chapters and paragraphs

The root **book.md** contains book metadata and description. Chapters live under **chapters/<number-slug>/** and every final paragraph is a numbered Markdown file.

## Chapter

A chapter contains chapter metadata, ordered final paragraphs, optional chapter writing-style override, resume and evaluation.

## Paragraph

A paragraph or scene contains frontmatter plus the final prose body. The paragraph page opens in reader mode; switch to Edit to change metadata and prose. Returning to reader mode asks whether to save or discard pending edits.

## Companion files

Paragraphs can have scripts, drafts, evaluations, reader evaluations and image assets. Reorder and deletion operations update managed companion paths.

Drafts live in `drafts/<chapter>/`. A book that still keeps some in an older place inside its chapter folders (`chapters/<chapter>/drafts/`, or `chapters/<chapter>/draft.md`) is told so above its chapters, with how many and where each goes: **Move them** moves them all in one commit, keeping their names (a name already taken gets `-from-chapter-folder` beside the draft that is there, which is never overwritten).
