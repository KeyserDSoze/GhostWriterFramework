import { RUN_TOOLS } from "./mcp-autopilot.js";
import { BIBLE_READ_TOOLS, BIBLE_WRITE_TOOLS } from "./mcp-bible.js";
import { GRAPH_READ_TOOLS, GRAPH_WRITE_TOOLS } from "./mcp-graph.js";
import type { McpTool } from "./mcp-kit.js";
import { MEMORY_READ_TOOLS, MEMORY_WRITE_TOOLS } from "./mcp-memory.js";
import { OUTLINE_READ_TOOLS, OUTLINE_WRITE_TOOLS } from "./mcp-outline.js";
import { QUALITY_READ_TOOLS, QUALITY_WRITE_TOOLS } from "./mcp-quality.js";
import { READ_TOOLS } from "./mcp-read.js";
import { WRITE_TOOLS } from "./mcp-write.js";
import { EDITORIAL_READ_TOOLS, EDITORIAL_RUN_TOOLS } from "./mcp-editorial.js";
import { RESEARCH_READ_TOOLS, RESEARCH_RUN_TOOLS } from "./mcp-research.js";
import { WRITING_READ_TOOLS, WRITING_RUN_TOOLS, WRITING_WRITE_TOOLS } from "./mcp-writing.js";
import { SCRIPTING_READ_TOOLS, SCRIPTING_RUN_TOOLS, SCRIPTING_WRITE_TOOLS } from "./mcp-scripting.js";
import { VERSION_READ_TOOLS, VERSION_RUN_TOOLS, VERSION_WRITE_TOOLS } from "./mcp-versions.js";
import { TEAM_READ_TOOLS, TEAM_WRITE_TOOLS } from "./mcp-team.js";
import { ENVIRONMENT_READ_TOOLS, ENVIRONMENT_WRITE_TOOLS } from "./mcp-environments.js";
import { SQUAD_READ_TOOLS, SQUAD_RUN_TOOLS } from "./mcp-squads.js";
import { SYNOPSIS_READ_TOOLS, SYNOPSIS_RUN_TOOLS, SYNOPSIS_WRITE_TOOLS } from "./mcp-synopsis.js";

/**
 * Every tool of a book's MCP, in the order `tools/list` gives them: what reads (`read`), then what changes the book (`write`), then what steers
 * its autopilot (`run`). The book is never an argument: it is the address the client called.
 *
 * Adding, renaming or changing a tool: run `npm run docs:tools -w narrarium-server`, which writes `mcp-tools.json` (what the public /mcp page of the site is made
 * from; `test/mcp-tools-docs.test.mjs` fails until you have), and give the tool its short line in English and in Italian in the site's `mcpBookTools.*.ts`.
 *
 * The tools of the Bible (`read_bible`, `read_design`, and `edit_bible`, which writes its decisions, questions, themes and rules) are `mcp-bible.ts`'s. The tools of the outline (the Scaletta, the `outline/` folder) are `mcp-outline.ts`'s, and each comes after the tools of its permission: `read_outline` and
 * `read_outline_entry` read it, `edit_outline` is the only tool that writes it (`write_file` refuses the folder: see `mcp-policy.ts`).
 *
 * The narrative network (`mcp-graph.ts`: `read_network`, `check_network`, `network_impact`, and `edit_network`, the only tool that writes it, the threads of `bible/` included), the editorial memory
 * (`mcp-memory.ts`: `read_memory`, and `propose_idea`, which records a proposal and never decides one) and the quality engine (`mcp-quality.ts`: `list_auditors`,
 * `read_findings`, and `decide_finding`) come after the tools of their permission too.
 */
export const TOOLS: readonly McpTool[] = [
  ...READ_TOOLS, ...OUTLINE_READ_TOOLS, ...BIBLE_READ_TOOLS, ...EDITORIAL_READ_TOOLS, ...GRAPH_READ_TOOLS, ...MEMORY_READ_TOOLS, ...QUALITY_READ_TOOLS, ...TEAM_READ_TOOLS, ...RESEARCH_READ_TOOLS, ...WRITING_READ_TOOLS, ...VERSION_READ_TOOLS, ...ENVIRONMENT_READ_TOOLS, ...SCRIPTING_READ_TOOLS, ...SYNOPSIS_READ_TOOLS, ...SQUAD_READ_TOOLS,
  ...WRITE_TOOLS, ...OUTLINE_WRITE_TOOLS, ...BIBLE_WRITE_TOOLS, ...GRAPH_WRITE_TOOLS, ...MEMORY_WRITE_TOOLS, ...QUALITY_WRITE_TOOLS, ...TEAM_WRITE_TOOLS, ...WRITING_WRITE_TOOLS, ...ENVIRONMENT_WRITE_TOOLS, ...SCRIPTING_WRITE_TOOLS, ...VERSION_WRITE_TOOLS, ...SYNOPSIS_WRITE_TOOLS,
  ...RUN_TOOLS, ...EDITORIAL_RUN_TOOLS, ...RESEARCH_RUN_TOOLS, ...WRITING_RUN_TOOLS, ...VERSION_RUN_TOOLS, ...SCRIPTING_RUN_TOOLS, ...SYNOPSIS_RUN_TOOLS, ...SQUAD_RUN_TOOLS,
];

export const toolNamed = (name: string): McpTool | undefined => TOOLS.find((tool) => tool.name === name);
