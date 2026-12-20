/** The director's plot questions to the author: the setting (autopilot settings, Review tab), the panel that asks, and the history. */
const authorChoicesEn = {
  autopilot: {
    authorChoices: {
      setting: {
        title: "Choices from the director",
        intro: "At the points you choose, the director can stop and ask you a few questions about where the story goes. Each question comes with ready answers (one recommended, others valid or out of the box) and a field for your own. The run waits for you; a question you leave unanswered counts as the recommended answer. The director asks only when there is a real fork, so a stage may pass without asking.",
        loopWord: "A loop is one round of «review, then fix»: the director judges, and the fixes follow.",
        stages: {
          planning: "Planning",
          scripting: "Scripting",
          writing: "Writing",
        },
        modes: {
          off: "Never",
          chapter: "At the end of the chapter",
          chapterPlanning: "When the plan is approved",
          loop: "At every loop",
        },
        help: {
          off: "The director decides alone. This is the default.",
          chapter: "One set of questions when the stage of that chapter ends, before the next step.",
          chapterPlanning: "One set of questions when the plan is approved, before any chapter is written.",
          loop: "A set of questions after every round of review, before the fixes, so your choice steers them. Expect more stops.",
        },
        live: "You can change this while the autopilot runs: it applies from the next checkpoint.",
        unsupported: "This personal server is too old to ask these questions. Update the server (Settings › Personal server) to use them.",
        stageHint: {
          planning: "The plan of the chapters.",
          scripting: "The scenes of each chapter.",
          writing: "The prose and its review.",
        },
      },
      panel: {
        title: "The director asks for your choices",
        chapter: "chapter {{chapter}}",
        round: "round {{round}}",
        stage: { planning: "Planning", scripting: "Scripting", writing: "Writing" },
        trigger: { loop: "end of a loop", chapter: "end of the chapter" },
        intro: "The run waits for you. Choose an answer for each question, or write your own; a question you leave as it is counts as the recommended answer.",
        question: "Question {{number}} of {{total}}",
        kind: { recommended: "Recommended", valid: "Valid", bold: "Out of the box" },
        own: "Write your own answer",
        ownLabel: "Your answer to question {{number}}",
        ownHelp: "Your words win over the options. The director follows them as written.",
        ownRequired: "Write your answer, or choose one of the options.",
        problems: "Question {{numbers}}: write your own answer or pick an option before sending.",
        send: "Send my choices",
        sending: "Sending…",
        acceptAll: "Accept all recommended",
        acceptAllHelp: "Answers every question with the recommended option and lets the autopilot go on.",
        sent: "Choices sent: the autopilot goes on.",
        closed: "These questions are no longer open: the page was refreshed. Your typed answers are kept, but they will not be sent.",
        failed: "The choices could not be sent: {{reason}} What you typed is kept.",
        refresh: "Refresh",
        open: "Open the questions",
        recommendedAnswer: "Recommended: {{label}}",
      },
      history: {
        title: "Your choices ({{count}})",
        applied: "Applied",
        notApplied: "No change",
        kind: { recommended: "Recommended", valid: "Valid", bold: "Out of the box", free: "Your words" },
      },
    },
  },
};

export default authorChoicesEn;
