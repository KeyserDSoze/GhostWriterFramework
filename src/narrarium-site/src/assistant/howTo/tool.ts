import { z } from "zod";
import { toolData, type ScopedTool } from "@/assistant/scopedTools";
import { findHowTo, howToAction, howToForModel } from "./find";

/**
 * `help-how-to`: the Copilot's one tool for «how do I do this in the app?». It reads the guides of the app (see `find.ts`) and gives the model the page that does it and the passages
 * that explain it, with a button that opens the page or the guide under the model's answer. It reads only: nothing is written, no AI is called, and a guide never comes with a secret.
 */

export const HELP_HOW_TO_ID = "help-how-to";
export const HELP_HOW_TO_ARGS = '{"question":"what to learn"}';
export const HELP_HOW_TO_LINE = `- ${HELP_HOW_TO_ID} {"question"}: the app's guide for «how do I…?».`;

const schema = z.object({ question: z.string().trim().min(1).max(600) }).strict();

export interface HowToEnv {
  italian: boolean;
}

export const helpHowToTool: ScopedTool<z.infer<typeof schema>, HowToEnv> = {
  id: HELP_HOW_TO_ID,
  description: "Finds in the app's own guides how to do something in the app, and where; reads only",
  args: HELP_HOW_TO_ARGS,
  schema,
  async run(args, env) {
    const result = await findHowTo(args.question, env.italian ? "it" : "en");
    return toolData(HELP_HOW_TO_ID, howToForModel(result), undefined, howToAction(result));
  },
};
