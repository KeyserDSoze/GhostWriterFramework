# Dati locali, GitHub, Drive e costi

> Dove vivono i dati nell'architettura offline-first.

## Fonte locale autorevole

Narrarium scrive prima ogni normale azione utente nello storage durevole del browser. Il dataset account comprende impostazioni, registro libri, stato reader, bookmark, azioni personalizzate, routing e credenziali AI, clipboard, costi, chat e segmenti lossless delle chat.

Gli errori remoti non annullano mai le modifiche locali. Lo stato globale distingue **Salvato localmente**, **Sync in attesa**, **richiede login** e repliche remote confermate.

Il Copilot segue la stessa regola: una modifica che applica (o annulla) non viene mai rifiutata perché il libro ha lavoro che GitHub non ha ancora, un commit locale o una modifica che non è un commit. Viene salvata come commit locale sopra, e, quando GitHub è raggiungibile, la normale sincronizzazione del libro la invia subito insieme al lavoro precedente, in ordine e senza mai forzare («Applicato e sincronizzato: 1 tua modifica e 3 precedenti»). Senza GitHub resta su questo dispositivo e parte con la prossima sincronizzazione; un vero conflitto apre la finestra dei conflitti e lascia la modifica salvata. Un file toccato dalla proposta che è cambiato dopo che era stata proposta ti lascia scegliere tra la tua versione e la proposta.

## Libri

Un libro può essere **solo locale** o collegato a GitHub. La modalità solo locale è predefinita e usa la stessa working copy di file, commit locali, dirty tracking, lock, diagnostica e snapshot di recovery senza inventare owner o repository remoti.

Un libro locale può essere collegato in seguito a una nuova repository GitHub privata. Identità repository locale, file, cronologia in attesa e recovery vengono conservati. Le operazioni repository GitHub ricevono un token risolto e non distinguono internamente OAuth da PAT.

## Repliche account

Google Drive, OneDrive e la repository GitHub privata `narrarium.settings` sono repliche indipendenti dello stesso dataset account logico. Sullo stesso browser può essere abilitata qualsiasi combinazione.

Provider attivi, token OAuth dei connettori, identità provider, stato retry, ID cartelle ed errori locali dei connettori appartengono esclusivamente al dispositivo e non vengono copiati su altri client.

Ogni copia remota possiede un manifest con:

- versione schema;
- UUID snapshot;
- ora di modifica UTC ISO-8601;
- device ID locale;
- vector clock;
- hash deterministico dei contenuti;
- la versione di Narrarium che l'ha scritta (dalla 0.151.0).

I vector clock classificano le repliche come uguali, avanti, indietro o divergenti. Le copie divergenti non vengono mai sovrascritte automaticamente. La scelta della copia autorevole crea un recovery e una nuova versione di riconciliazione che domina tutti i vector clock osservati.

L'hash dei contenuti si controlla su ciò che è salvato, esattamente come chi l'ha scritto l'ha salvato, prima che questa versione di Narrarium lo legga: qualunque cosa una versione successiva aggiunga o completi quando legge, la copia scritta da una versione precedente si legge di nuovo. Una copia il cui contenuto non corrisponde al suo hash (una scrittura non completata, file modificati fuori da Narrarium) viene rifiutata e non se ne prende nulla: **Sincronizza di nuovo** la rilegge, e **Ripara da questo dispositivo** la sostituisce con i dati di questo dispositivo, dopo che hai confermato, come una nuova versione che ogni dispositivo prende.

Un'app più vecchia lascia com'è una copia scritta da una versione più recente di Narrarium: non la prende e non la sovrascrive, così non si perde nulla di ciò che la versione più recente ha salvato, e Account e sincronizzazione dice quale versione l'ha scritta e come aggiornare. Le modifiche che fai nel frattempo restano sul dispositivo e si sincronizzano dopo l'aggiornamento.

## Dati account GitHub

Il sync account GitHub usa esattamente `narrarium.settings`. Se manca, viene creata privata. Una repository pubblica viene rifiutata prima del caricamento. Le scritture usano un unico commit Git aggregato come `Sync Narrarium account data`, non un commit per carattere.

Il PAT è supportato direttamente, e anche l'accesso con la GitHub App di Narrarium tramite il servizio di accesso (vedi `github-oauth-static-client.md`). I token dell'app durano 8 ore e sono rinnovati dal servizio di accesso; restano su questo dispositivo e non fanno mai parte del dataset dell'account, a differenza di un PAT, che resta sincronizzabile come sempre.

## Drive

Google Drive e OneDrive restano disponibili come repliche account e destinazioni di esportazione opzionali. I vecchi file di impostazioni, costi, clipboard e chat possono essere importati nel dataset locale comune. I nuovi snapshot account usano revisioni condizionali del provider quando disponibili per non sovrascrivere modifiche concorrenti.

La disconnessione lascia intatti dati locali e remoti. La cancellazione remota è un'azione separata e confermata esplicitamente.

### Credenziali durature

Di norma una connessione Google o OneDrive ha un access token che dura circa un'ora (Google) o fino a 24 ore (Microsoft), poi la replica ti chiede di riconnetterti. Con il servizio di accesso di Narrarium (il Worker Cloudflare che fa anche da proxy per GitHub Models), Account e sincronizzazione può invece collegarsi con **credenziali durature**. Si rinnovano da sole, in silenzio e senza finestre, quindi la sincronizzazione continua; le schede Google Drive e OneDrive dicono che tipo di credenziali ha la connessione e propongono **Passa a credenziali durature** quando il servizio è disponibile. Senza il servizio non cambia nulla.

- **Google:** nessuna scadenza finché non revochi l'accesso (la schermata di consenso OAuth deve essere **In produzione**; in *Testing* scadono dopo 7 giorni). Google le rilascia solo quando dai il consenso: se una riconnessione non le porta, la scheda lo dice e spiega come ottenerle.
- **Microsoft:** 90 giorni, rinnovati a ogni uso.
- Restano solo su questo dispositivo, e solo se è attivo **Ricorda la connessione su questo dispositivo**: sigillate con una chiave che non si può esportare, mai nei dati account sincronizzati, nelle esportazioni o nei log. Proteggono la copia conservata; non proteggono da uno script che gira nella pagina.
- **Disconnetti** le dimentica su questo dispositivo e revoca quelle di Google. Microsoft non offre al servizio una revoca: revoca dalla pagina delle autorizzazioni delle app del tuo account Microsoft.
- Un rinnovo rifiutato porta la replica su **Accesso necessario** e l'indicatore nell'header ti invita a riconnetterti. Una connessione interrotta o un servizio occupato sono solo un errore e si riprova più tardi.

## Costi ed esportazioni

I contatori dei costi vengono salvati subito in locale e partecipano alla versione account. DOCX, PDF, EPUB, pacchetti di submission e chat esportate restano artefatti generati, scaricabili o caricabili in una cartella Drive scelta.

## Limiti repository nel browser

- file di testo o Markdown: **2 MiB**;
- asset binario: **25 MiB**;
- singola mutazione repository: **50 MiB**;
- singolo trasferimento clone, pull o repair: **250 MiB**, ulteriormente limitato dalla quota browser disponibile.
