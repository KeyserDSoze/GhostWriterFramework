/**
 * The Script services of the engine (`narrarium-engine/script`): one save path with the ledger in the same commit and a relative gate (`mutation`),
 * the state of the ledger and the ledger that goes with other writes (`ledger`), the brief of a script for the Ghostwriter that never sends what the
 * scene may not know (`context`), and which script belongs to which scene (`identity`). The format itself (parser, printer, edits, diagnostics,
 * legend) is the core's `narrarium/script`, re-exported here so that a host needs one import. The Scripting environment adds its units
 * (`units`: consolidation, staleness) and its proposals (`candidates`: proposed Scripts, their comparison and their use).
 */
export * from "./mutation.js";
export * from "./ledger.js";
export * from "./context.js";
export * from "./identity.js";
export * from "./units.js";
export * from "./candidates.js";
export * from "./chapter.js";
export * from "./prompts.js";
export * from "./generate.js";
export * from "./editorial.js";
export * from "./states.js";
export * from "./votes.js";
export * from "./view.js";
export * from "./blocks.js";
export { buildScriptLedgerDocument, isScriptLedgerSource, parseScriptLedgerData, scriptLedgerGeneratedAt, SCENE_SCRIPT_PATH, SCRIPT_LEDGER_PATH, type ScriptLedger, type ScriptLedgerSourceFile } from "narrarium/script-ledger";
export * from "narrarium/script";
