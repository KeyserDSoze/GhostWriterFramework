/** Texts of the Team page of a book: the hub that opens each member of the team, bundled with it (see `@/i18n/teamHub`). */
const teamHubEn = {
  teamHub: {
    title: "Team",
    description: "Everyone who works on this book besides you. Each member has a page with its profiles: who it is, how it works and where its changes apply.",
    open: "Open",
    sections: {
      steering: "Steering",
      writing: "Writing",
      challenge: "Challenge and defend",
      evaluation: "Evaluation",
    },
    members: {
      director: "Stands in for you when the autopilot works alone, and gives its opinion on the book, a chapter or a scene.",
      brainstormer: "Proposes new ideas and other versions of the Synopsis, the Bible and the chapters.",
      ghostwriters: "The voices that write the prose: choose one for the book, a chapter or a scene.",
      researchers: "Answer questions of fact with sources: a place, an era, how things work.",
      provocateurs: "Challenge the work with divergent ideas, objections and questions.",
      guardians: "Defend what works and contest the changes that make it worse.",
      auditors: "Check the text against rules and consistency, and report what they find.",
      "evaluation-style": "How chapters and scenes are judged: the criteria, the scale and the tone.",
      "simulated-readers": "Readers with tastes of their own, who read the chapters and judge them.",
    },
  },
} as const;

export default teamHubEn;
