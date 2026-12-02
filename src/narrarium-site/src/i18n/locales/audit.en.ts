/** Texts of the Audit of a book (the page, the findings, the auditors' editor), loaded with them (see `@/i18n/audit`): the app entry keeps the items of the menus. */
export default {
  audit: {
    runConfirm: "Run the audit now? This starts model requests and writes the report.",
    badge: "Manuscript consistency audit",
    scopes: {
      book: "Book",
      chapter: "Chapter",
      paragraph: "Paragraph"
    },
    stale: "Outdated",
    staleDescription: "The target or one of its dependencies changed after this report was generated. Update the audit to evaluate the current sources.",
    disabled: "Audit is disabled in this book's settings.",
    missingModel: "No executable AI model is configured for the Audit task.",
    none: "None.",
    depth: {
      label: "Audit depth",
      quick: "Quick",
      standard: "Standard",
      deep: "Deep"
    },
    actions: {
      rerun: "Rerun audit",
      cancel: "Cancel",
      openBookSettings: "Open book settings",
      openAiIntegrations: "Configure AI Integrations",
      openSource: "Open source",
      saveNote: "Save note",
    },
    messages: {
      runComplete: "Audit completed",
      deleted: "Audit report deleted",
      findingSaved: "Finding updated"
    },
    errors: {
      runFailed: "Audit failed",
      loadFailed: "Failed to load audit report",
      deleteFailed: "Failed to delete audit report",
      updateFailed: "Failed to update finding"
    },
    progress: {
      pending: "Ready",
      preparingContext: "Preparing complete source context",
      running: "Auditing source documents",
      synthesizing: "Synthesizing findings across sources",
      completed: "Audit completed",
      failed: "Audit failed",
      cancelled: "Audit cancelled",
      loading: "Loading audit report"
    },
    empty: {
      title: "No audit report yet",
      description: "Run a complete-coverage audit for this target. A report is written only after every analysis and synthesis pass succeeds."
    },
    cards: {
      result: "Result",
      total: "Total findings",
      open: "Open",
      critical: "Critical"
    },
    results: {
      passed: "Passed",
      "passed-with-warnings": "Passed with warnings",
      "needs-review": "Needs review",
      failed: "Failed"
    },
    summary: {
      title: "Executive summary",
      fixOrder: "Recommended fix order",
      finalAssessment: "Final assessment",
      strategy: "Complete coverage: {{passes}} model passes across {{chunks}} source chunks."
    },
    filters: {
      title: "Filter findings",
      all: "All",
      severity: "Severity",
      certainty: "Certainty",
      category: "Category",
      status: "Status",
      open: "Open",
      resolved: "Resolved",
      falsePositive: "False positive",
      clear: "Clear status filter"
    },
    severities: {
      critical: "Critical",
      high: "High",
      medium: "Medium",
      low: "Low",
      informational: "Informational"
    },
    certainties: {
      confirmed: "Confirmed",
      probable: "Probable",
      possible: "Possible",
      "needs-context": "Needs context"
    },
    statuses: {
      open: "Open",
      resolved: "Resolved",
      ignored: "Ignored",
      "false-positive": "False positive",
      "needs-review": "Needs review"
    },
    categories: {
      timeline: "Timeline",
      secret: "Secret",
      character: "Character",
      "character-voice": "Character voice",
      "character-knowledge": "Character knowledge",
      relationship: "Relationship",
      location: "Location",
      item: "Item",
      faction: "Faction",
      worldbuilding: "Worldbuilding",
      plot: "Plot",
      "spatial-continuity": "Spatial continuity",
      "narrative-continuity": "Narrative continuity",
      "point-of-view": "Point of view",
      "writing-style": "Writing style",
      terminology: "Terminology",
      metadata: "Metadata",
      "missing-information": "Missing information",
      "punctuation-consistency": "Punctuation consistency",
      other: "Other"
    },
    findings: {
      title: "Findings",
      noMatches: "No findings match the current filters.",
      evidence: "Evidence",
      source: "Source",
      conflict: "Conflict explanation",
      fix: "Correction suggestion",
      status: "Status",
      authorNote: "Author note",
      authorNotePlaceholder: "Record a decision, exception, or follow-up note."
    },
    delete: {
      title: "Delete audit report?",
      description: "This removes the saved report and its finding statuses and author notes. Source manuscript files are not changed.",
      confirm: "Delete report"
    },
  },
};
