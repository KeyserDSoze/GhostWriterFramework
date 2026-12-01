/**
 * The Editorial Quality Engine: configurable auditors (the «Custodi» among the built-in ones), one model of findings for the standalone Audit and the
 * editorial loops with a lifecycle that only a real verification closes, the reports of the Audit in the files the site writes, the AI side of an auditor,
 * and the comparison of versions.
 */
export * from "./findings.js";
export * from "./builtin-auditors.js";
export * from "./auditors.js";
export * from "./migration.js";
export * from "./selection.js";
export * from "./report.js";
export * from "./reply.js";
export * from "./comparison.js";
