/** The director's plot questions to the author: the setting (autopilot settings, Review tab), the panel that asks, and the history. */
const authorChoicesEn = {
  autopilot: {
    authorChoices: {
      setting: {
        title: "Choices from the director",
        intro: "At the points you choose, the Director stops the run and asks you a few questions about where the story goes. Each question comes with ready answers (one recommended, others valid or out of the box) and a field for your own. The run waits for you, with no time limit. A question you leave unanswered counts as the recommended answer; a different answer, or your own words, makes the unit go one more round that follows your choice. The Director asks only when there is a real fork, so a checkpoint may pass without a question.",
        loopWord: "A loop is one round of a unit's work: a version is made and checked, then the Director decides.",
        stages: {
          planning: "Design",
          scripting: "Scripts",
          writing: "Writing",
        },
        modes: {
          off: "Never",
          loop: "At every loop",
          chapterPlanning: "At the end of each design",
          chapterScripting: "At the end of each chapter's Scripts",
          chapterWriting: "At the end of each chapter's prose",
        },
        help: {
          off: "The Director decides alone. This is the default.",
          loop: "After the Director's verdict of every round, before the next round starts, so your choice steers it. Expect more stops.",
          chapterPlanning: "Once for each unit (the Synopsis, then each chapter's design), when its rounds are over and before its result is applied.",
          chapterScripting: "Once for each chapter's Scripts, when its rounds are over and before the result is applied.",
          chapterWriting: "Once for each chapter's prose, when its rounds are over and before the result is applied.",
        },
        live: "You can change this while the autopilot runs: it applies from the next checkpoint.",
        unsupported: "This personal server is too old to ask these questions. Update the server (Settings › Personal server) to use them.",
        stageHint: {
          planning: "The Synopsis and the design of each chapter.",
          scripting: "The Scripts of each chapter.",
          writing: "The prose of each chapter.",
        },
      },
      panel: {
        title: "The director asks for your choices",
        chapter: "chapter {{chapter}}",
        round: "round {{round}}",
        stage: { planning: "Design", scripting: "Scripts", writing: "Writing" },
        trigger: { loop: "after the Director's verdict", chapter: "its rounds are over" },
        intro: "The run waits for you. Choose an answer for each question, or write your own; a question you leave as it is counts as the recommended answer. A different answer makes this unit go one more round that follows your choice.",
        question: "Question {{number}} of {{total}}",
        kind: { recommended: "Recommended", valid: "Valid", bold: "Out of the box" },
        own: "Write your own answer",
        ownLabel: "Your answer to question {{number}}",
        ownHelp: "Your words win over the options. The next round follows them as written.",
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
