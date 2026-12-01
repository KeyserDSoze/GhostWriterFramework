/** Texts of a review of the design on request that writes again what falls short (#131): its target, its rounds and its cost, in the Studio and in «Before and after». */
const reviewRewriteEn = {
  reviewRewrite: {
    toggle: "Write again the chapters under the target",
    toggleHint: "The autopilot's chapters are written again from the version kept before the last run of the design and the chapter now, then judged again. Yours are never rewritten: their new version waits for you in Before and after.",
    target: "Target",
    targetDirector: "The director's approval score",
    targetOption: "{{score}} out of 10",
    rounds: "Times a chapter is judged at most",
    roundsOption_one: "{{count}} time",
    roundsOption_other: "{{count}} times",
    finalDecision: {
      label: "End with one forced final decision",
      hint: "Inside the judgements you chose, never one more: the last rewrite is the Brainstormer's decisive one and the last judgement decides the result. With one judgement, the rewrite and its check are part of it.",
      oldServer: "This personal server is older than {{version}}: update it to use the final decision round.",
    },
    estimate: "About {{calls}} calls · {{cost}}",
    noPrice: "no price for this model",
    blocked: "This personal server cannot write the chapters again (it needs the release {{version}} or later): update it, or ask the review without it.",
  },
};

export default reviewRewriteEn;
