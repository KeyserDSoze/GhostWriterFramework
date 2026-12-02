/**
 * The Narrarium Script format (`narrarium/script`): one lossless parser and printer of every generation of scripts, the edits of a document, what a
 * body says (`analyzeScript`, `parseScriptBody`), its problems by line (`scriptDiagnostics`), the checks of the prose against a script and the legend.
 * Browser-safe: no Node module and no dependency.
 */
export * from "./syntax.js";
export * from "./edit.js";
export * from "./semantics.js";
export * from "./legend.js";
export * from "./prose-checks.js";
