/** I testi dell'avviso di un libro di cui non si legge la struttura, caricati con lui (vedi `@/i18n/bookStructureError`). */
export default {
  bookStructureError: {
    LEGACY_REPOSITORY_AUTH_REQUIRED: { title: "Questo libro locale richiede la verifica dell'account", description: "Narrarium ha trovato una copia locale creata prima del rafforzamento delle identità account. Autenticati di nuovo con lo stesso account provider per recuperarla in sicurezza." },
    LEGACY_REPOSITORY_COPY_CONFLICT: { title: "Entrambe le copie locali sono state conservate", description: "Narrarium ha trovato dati locali che non possono essere sostituiti in sicurezza. Conserva o esporta le copie e controlla lo stato del repository prima di decidere quale usare." },
    LEGACY_REPOSITORY_ADOPTION_DECLINED: { title: "La copia precedente non è stata adottata", description: "Entrambe le copie locali e l'autorizzazione corrente sono state conservate. Riprova solo quando vuoi confermare l'adozione." },
    LEGACY_REPOSITORY_CHANGED: { title: "La copia locale è cambiata durante il recupero", description: "Narrarium ha conservato ogni copia. Ispeziona di nuovo il repository prima di riprovare il recupero." },
    repositoryStatus: "Stato repository",
    reviewAdoption: "Verifica adozione",
    adoptionConfirm: "Conferma che Narrarium possa adottare questa copia locale precedente all'aggiornamento per questo libro e account esatti. Questa autorizzazione monouso scade tra cinque minuti.",
    adoptionConfirmReplace: "Conferma l'adozione della copia locale precedente all'aggiornamento e l'eliminazione della copia locale speculare più recente e sostituibile. La copia speculare non contiene modifiche o commit locali. Questa autorizzazione monouso scade tra cinque minuti.",
    confirmAdoption: "Conferma adozione",
    retryInspect: "Ispeziona di nuovo",
    reauthenticate: {
      google: "Autenticati di nuovo con Google",
      microsoft: "Autenticati di nuovo con Microsoft",
    },
  },
};
