/** Texts of the choice of where a Director job runs, bundled with the component (see `@/i18n/directorHost`). */
const directorHostEn = {
  directorHost: {
    legend: "Where the Director works",
    now: "The book is on {{host}} now.",
    host: { browser: "this browser", server: "your personal server" },
    browser: {
      name: "This browser",
      help: "Keep this tab open until it ends. What the Director decides is saved in this browser's copy of the book.",
    },
    server: {
      name: "My personal server",
      help: "You can close this page: the work goes on. When it ends, the Director's choices are brought back to this browser and checked.",
    },
    why: {
      "no-server": "No personal server is set up.",
      unverified: "The server has not answered or been verified yet.",
      outdated: "Your server is too old to run the Director: update it first.",
    },
    settings: "Open Settings → Personal server",
    moves: {
      server: "The book will move to your server first (it is published, the server takes it and the two copies are checked), then the Director starts.",
      browser: "The book will come back to this browser first (the server publishes its work, this browser takes it and the two copies are checked), then the Director starts.",
    },
    back: {
      server: "Move the book back to your server when the Director has finished",
      browser: "Move the book back to this browser when the Director has finished",
    },
    backHelp: {
      server: "Without it the book stays in this browser until you move it back from the Autopilot page.",
      browser: "Without it the book stays on your server until you move it back from the Autopilot page.",
    },
    steps: {
      checking: "Checking the server…",
      moving: "Moving the book…",
      syncing: "Making the server's copy current, so that it judges your latest drafts…",
      starting: "Starting the Director…",
    },
    thenStart: "the Director starts by itself.",
    consent: {
      ai: "Your server does not have your AI configuration yet, and it never receives it unasked.",
      aiBox: "Send my AI configuration to my server",
      github: "Your server does not have this book's GitHub token yet, and it never receives it unasked.",
      githubBox: "Send this book's GitHub token to my server",
      "github-connection": "The server is not connected to GitHub, so it cannot use its own connection for this book.",
      tryAgain: "Then press Start again.",
    },
    old: "Your personal server is too old to run the Director as this version of Narrarium does.",
  },
};

export default directorHostEn;
