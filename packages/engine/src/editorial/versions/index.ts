export * from "./synopsis.js";
// The author's choice about a draft of the Synopsis as a service every host calls (keep the current entry, use the draft with the app's checks).
export * from "./synopsis-choice.js";
export * from "./synopsis-resolve.js";
// «Let the Director choose» for the three environments (`resolveProposals({ level })`).
export * from "./resolve.js";
// «Clean up the drafts of the Synopsis»: the deletions of the decided, out-of-date (and, when asked, replaced or pending) drafts, with the records that existed only for them.
export * from "./synopsis-cleanup.js";
export * from "./prose.js";
export * from "./choices.js";
export * from "./director-choice.js";
// WS8 (mandate 2 §8): the universal comparison — one model of the versions of every level, «Merge with a prompt», «Regenerate with a prompt», «Ask the readers».
export * from "./version-model.js";
export * from "./version-context.js";
export * from "./version-levels.js";
export * from "./merge.js";
export * from "./version-readers.js";
export * from "./version-regenerate.js";
export * from "./version-script.js";
export * from "./version-operations.js";
export * from "./version-brainstorm.js";
