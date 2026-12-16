/** Texts of the notice of a book whose structure cannot be read, loaded with it (see `@/i18n/bookStructureError`). */
export default {
  bookStructureError: {
    LEGACY_REPOSITORY_AUTH_REQUIRED: { title: "This local book needs account verification", description: "Narrarium found an existing local copy created before account identities were strengthened. Re-authenticate with the same provider account to recover it safely." },
    LEGACY_REPOSITORY_COPY_CONFLICT: { title: "Both local copies were preserved", description: "Narrarium found local data that cannot be replaced safely. Keep or export the copies and review repository status before deciding which copy to use." },
    LEGACY_REPOSITORY_ADOPTION_DECLINED: { title: "Legacy copy was not adopted", description: "Both local copies and the current authorization were preserved. Retry only when you are ready to confirm adoption." },
    LEGACY_REPOSITORY_CHANGED: { title: "The local copy changed during recovery", description: "Narrarium preserved every copy. Re-inspect the repository before retrying recovery." },
    LAYOUT_NEWER_SCHEMA: { title: "This repository needs a newer Narrarium", description: "Its project.md was written by a newer version of the app. Update Narrarium to open it; nothing was read as a book and nothing was changed." },
    LAYOUT_UNREADABLE: { title: "This repository's project.md cannot be read", description: "Narrarium does not open a repository whose project.md it cannot read whole, and it changed nothing. Fix or restore the file on GitHub, then reload." },
    LAYOUT_NOT_A_PROJECT: { title: "This repository is not a Narrarium project", description: "It has no project.md (a book at the root of a repository was never migrated to a project). Narrarium opens only projects: nothing was opened or changed. If the repository on GitHub is a project now, open the repository status and re-clone it from GitHub." },
    LAYOUT_ROOT_UNKNOWN: { title: "This book is not listed in its project", description: "The project.md of this repository does not list this book. Nothing was opened or changed." },
    repositoryStatus: "Repository Status",
    reviewAdoption: "Review adoption",
    adoptionConfirm: "Confirm that Narrarium may adopt this pre-upgrade local copy for this exact book and account. This one-time authorization expires in five minutes.",
    adoptionConfirmReplace: "Confirm adoption of the pre-upgrade local copy and deletion of the newer disposable local mirror. The mirror has no local edits or commits. This one-time authorization expires in five minutes.",
    confirmAdoption: "Confirm adoption",
    retryInspect: "Re-inspect",
    reauthenticate: {
      google: "Re-authenticate with Google",
      microsoft: "Re-authenticate with Microsoft",
    },
  },
};
