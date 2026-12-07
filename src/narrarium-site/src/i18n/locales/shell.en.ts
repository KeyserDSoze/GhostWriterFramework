/**
 * Texts of the shell on a phone (the menu drawer), of the save bar of the settings and of the autopilot launcher (how many autopilots run, and how
 * many wait for the author), bundled with the app shell (see `@/i18n/shell`): the public pages do not download them.
 */
const shellEn = {
  pwaUpdate: {
    title: "App and updates",
    description: "Which version this device runs, which one the site serves, what the app files are doing, and a way to get the newest version for sure.",
    chip: "Update",
    chipLabel: "Update available: v{{version}}. Open the update.",
    chipStale: "Reload",
    chipStaleLabel: "This page is out of date. Open the update.",
    menuCheck: "Check for updates",
  },
  shortcuts: {
    items: {
      annotate: "Annotate the passage selected in the reader",
    },
  },
  nav: {
    annotations: "Annotations",
    annotationTags: "Annotation tags",
    appearance: "Appearance",
    bookAnnotations: "Annotations",
  },
  shell: {
    navMenu: "Navigation menu",
    moreLabel: "More: costs, branch, repository, panels",
    moreTitle: "More",
    moreCosts: "Costs",
    moreBranch: "Branch",
    moreRepository: "Repository",
    morePanels: "Panels and tools",
    tools: "Tools: book actions, autopilot, Copilot",
    openStudio: "Open the Studio",
  },
  studioNavigator: {
    open: "Open Studio chapter navigator",
    close: "Close Studio chapter navigator",
    label: "Studio chapter navigation",
    title: "Chapters",
    progress: "Drafts decided: {{decided}} of {{total}}",
    view: "Chapter view",
    all: "All chapters",
    one: "One chapter",
    chapters: "Studio chapters and states",
    book: "book",
    chapterState: "{{chapter}} · {{title}} · {{state}}",
    states: { active: "The Director is working on it", queued: "Queued for the Director", waiting: "Waits for you", pending: "To decide", decided: "Drafts decided", untouched: "No draft" },
    legend: "What the dots say",
    previous: "Previous",
    next: "Next",
    jump: "Jump to chapter number",
    go: "Go",
    nextChoice: "Decide now / next choice",
    followLive: "Follow live through Director decisions",
  },
  settingsBar: {
    label: "Saving the settings",
    unsaved: "Unsaved changes",
    saving: "Saving…",
    saved: "All changes saved",
    failed: "Not saved: {{reason}}",
  },
  autopilot: {
    launcherRunning_one: "{{count}} autopilot running",
    launcherRunning_other: "{{count}} autopilots running",
    launcherAttention_one: "{{count}} needs you",
    launcherAttention_other: "{{count}} need you",
  },
};

export default shellEn;
