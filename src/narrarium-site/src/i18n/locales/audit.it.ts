/** I testi dell'Audit di un libro (la pagina, i rilievi, l'editor degli auditor), caricati con loro (vedi `@/i18n/audit`): l'ingresso dell'app tiene le voci dei menu. */
export default {
  audit: {
    runConfirm: "Eseguire ora l'audit? Verranno avviate richieste al modello e scritto il report.",
    badge: "Audit di coerenza del manoscritto",
    scopes: {
      book: "Libro",
      chapter: "Capitolo",
      paragraph: "Paragrafo"
    },
    stale: "Non aggiornato",
    staleDescription: "Il contenuto o una delle sue dipendenze è cambiato dopo la generazione del report. Aggiorna l'audit per valutare le fonti correnti.",
    disabled: "L'audit è disabilitato nelle impostazioni di questo libro.",
    missingModel: "Nessun modello AI eseguibile è configurato per il task Audit.",
    none: "Nessuno.",
    depth: {
      label: "Profondità audit",
      quick: "Rapido",
      standard: "Standard",
      deep: "Approfondito"
    },
    actions: {
      rerun: "Ripeti audit",
      cancel: "Annulla",
      openBookSettings: "Apri impostazioni libro",
      openAiIntegrations: "Configura Integrazioni AI",
      openSource: "Apri fonte",
      saveNote: "Salva nota",
    },
    messages: {
      runComplete: "Audit completato",
      deleted: "Report audit eliminato",
      findingSaved: "Problema aggiornato"
    },
    errors: {
      runFailed: "Audit non riuscito",
      loadFailed: "Caricamento report audit non riuscito",
      deleteFailed: "Eliminazione report audit non riuscita",
      updateFailed: "Aggiornamento problema non riuscito"
    },
    progress: {
      pending: "Pronto",
      preparingContext: "Preparazione del contesto completo",
      running: "Analisi dei documenti sorgente",
      synthesizing: "Sintesi dei problemi tra le fonti",
      completed: "Audit completato",
      failed: "Audit non riuscito",
      cancelled: "Audit annullato",
      loading: "Caricamento report audit"
    },
    empty: {
      title: "Nessun report audit",
      description: "Avvia un audit a copertura completa per questo contenuto. Il report viene scritto solo se ogni passaggio di analisi e sintesi riesce."
    },
    cards: {
      result: "Esito",
      total: "Problemi totali",
      open: "Aperti",
      critical: "Critici"
    },
    results: {
      passed: "Superato",
      "passed-with-warnings": "Superato con avvisi",
      "needs-review": "Richiede revisione",
      failed: "Fallito"
    },
    summary: {
      title: "Sintesi esecutiva",
      fixOrder: "Ordine di correzione consigliato",
      finalAssessment: "Valutazione finale",
      strategy: "Copertura completa: {{passes}} passaggi del modello su {{chunks}} blocchi sorgente."
    },
    filters: {
      title: "Filtra problemi",
      all: "Tutti",
      severity: "Severità",
      certainty: "Certezza",
      category: "Categoria",
      status: "Stato",
      open: "Aperti",
      resolved: "Risolti",
      falsePositive: "Falso positivo",
      clear: "Rimuovi filtro stato"
    },
    severities: {
      critical: "Critica",
      high: "Alta",
      medium: "Media",
      low: "Bassa",
      informational: "Informativa"
    },
    certainties: {
      confirmed: "Confermato",
      probable: "Probabile",
      possible: "Possibile",
      "needs-context": "Richiede contesto"
    },
    statuses: {
      open: "Aperto",
      resolved: "Risolto",
      ignored: "Ignorato",
      "false-positive": "Falso positivo",
      "needs-review": "Da verificare"
    },
    categories: {
      timeline: "Timeline",
      secret: "Segreto",
      character: "Personaggio",
      "character-voice": "Voce del personaggio",
      "character-knowledge": "Conoscenze del personaggio",
      relationship: "Relazione",
      location: "Luogo",
      item: "Oggetto",
      faction: "Fazione",
      worldbuilding: "Worldbuilding",
      plot: "Trama",
      "spatial-continuity": "Continuità spaziale",
      "narrative-continuity": "Continuità narrativa",
      "point-of-view": "Punto di vista",
      "writing-style": "Stile di scrittura",
      terminology: "Terminologia",
      metadata: "Metadati",
      "missing-information": "Informazioni mancanti",
      "punctuation-consistency": "Coerenza della punteggiatura",
      other: "Altro"
    },
    findings: {
      title: "Problemi",
      noMatches: "Nessun problema corrisponde ai filtri correnti.",
      evidence: "Evidenza",
      source: "Fonte",
      conflict: "Spiegazione del conflitto",
      fix: "Suggerimento di correzione",
      status: "Stato",
      authorNote: "Nota dell'autore",
      authorNotePlaceholder: "Registra una decisione, un'eccezione o una nota di follow-up."
    },
    delete: {
      title: "Eliminare il report audit?",
      description: "Questa operazione rimuove il report salvato, gli stati dei problemi e le note dell'autore. I file sorgente del manoscritto non vengono modificati.",
      confirm: "Elimina report"
    },
  },
};
