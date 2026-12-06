/** Texts of the one status of a book (where it lives, what works on it, what waits, what needs the author), bundled with the component (see `@/i18n/bookStatus`). */
const bookStatusEn = {
  bookStatus: {
    label: "Status of the book",
    lives: { label: "Lives on", browser: "this browser", server: "your personal server" },
    works: {
      label: "Working",
      idle: "nothing",
      autopilot: "the autopilot",
      director: "the Director",
      moving: "moving the book",
      syncing: "syncing",
    },
    waiting: {
      label: "Waiting",
      none: "nothing",
      "server-to-github": { failed: "the server's work is not on GitHub yet", pending: "the server's work for GitHub", syncing: "the server's work is going to GitHub" },
      "browser-to-server": { failed: "this browser's changes are not on the server yet", pending: "this browser's changes for the server", syncing: "this browser's changes are going to the server" },
      "server-to-browser": { failed: "the server's choices are not in this browser yet", pending: "the server's work for this browser", syncing: "the server's choices are coming to this browser" },
    },
    needs: {
      label: "Needs you",
      none: "nothing",
      githubConflict_one: "{{count}} file changed on GitHub and on the server",
      githubConflict_other: "{{count}} files changed on GitHub and on the server",
      githubConflictUnknown: "GitHub and the server changed the same files",
      fileConflicts_one: "{{count}} file changed on this device and on the server",
      fileConflicts_other: "{{count}} files changed on this device and on the server",
      notInBrowser: "the Director's choices are on the server, not here",
    },
    resolve: "Resolve now",
    hide: "Hide",
    sync: "Sync now",
    next: "the book goes on by itself.",
  },
};

export default bookStatusEn;
