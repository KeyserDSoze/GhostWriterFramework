# Impostazioni, privacy e recupero

Narrarium non conserva libro o credenziali su server Narrarium. GitHub conserva il libro; il tuo Drive conserva impostazioni e dati privati; i provider configurati elaborano le richieste AI.

## Restare collegati a Google Drive e OneDrive

Account e sincronizzazione si collega con **credenziali durature** quando il servizio di accesso di Narrarium è disponibile, così non devi accedere di nuovo ogni ora. Il servizio è un Worker Cloudflare che custodisce i segreti client di Google e Microsoft e rinnova i token per il tuo browser; non conserva nulla. Il refresh token lo tiene il tuo browser, solo se hai scelto **Ricorda la connessione su questo dispositivo**, sigillato con una chiave che non si può esportare. Non finisce mai nei dati sincronizzati, nelle esportazioni o nei log. Questo protegge la copia conservata, non da uno script che gira nella pagina.

- **Google:** nessuna scadenza finché non revochi l'accesso (l'app deve essere pubblicata, altrimenti 7 giorni). **Microsoft:** 90 giorni, rinnovati a ogni uso.
- **Disconnetti** le dimentica su questo dispositivo e revoca quelle di Google; quelle di Microsoft si possono revocare solo dal tuo account Microsoft.
- Senza il servizio non cambia nulla: vale l'accesso di sempre, di un'ora (Google) o di 24 ore (Microsoft), e non compare nessuna offerta.

## Cosa chiede Narrarium a Google

A ogni accesso con Google Narrarium chiede solo permessi **non sensibili**: chi sei (`openid`, `profile`, `email`), `drive.appdata` (una cartella nascosta dell'app) e `drive.file` (solo i file e le cartelle che Narrarium crea nel tuo Drive: la cartella **Narrarium** con i dati dell'account e la cartella in cui vanno le esportazioni). Google non richiede verifica e non mostra l'avviso «app non verificata». L'accesso dice anche a Google di non aggiungere i permessi che questo account aveva consentito con le versioni precedenti (`include_granted_scopes=false`), così il vecchio permesso completo su Drive non rientra nel consenso.

- **L'accesso completo a Drive** (lo scope limitato `drive`) non viene mai chiesto all'accesso. Si chiede solo se scegli qualcosa che lo richiede: esportare in una cartella che c'era già, o recuperare le chat di una versione precedente che Google nasconde a Narrarium. La schermata dice perché, Google avvisa che l'app non è verificata per esso, e il permesso resta solo finché la pagina è aperta; ritiralo su myaccount.google.com/connections.
- **Quando un accesso scade**, la scheda di Google dice «Accedi di nuovo a Google Drive su questo dispositivo», perché è scaduto (le credenziali di sessione durano circa un'ora; quelle durature si rinnovano in background tramite il servizio di accesso) e offre il passaggio a quelle durature dove il servizio c'è. I tuoi dati restano al sicuro su questo dispositivo.
- **Controlla la configurazione di Google** (nella scheda di Google) mostra i permessi che il sito chiede, il numero del progetto Google Cloud del suo client id (mai il resto) e la lista per il proprietario del progetto: il **Pubblico** deve essere «In produzione» (in «Test» possono accedere solo gli utenti di prova e l'accesso scade dopo 7 giorni); il client id deve appartenere a quel progetto; gli scope nella console (Accesso ai dati) devono coincidere con l'elenco; togli i vecchi consensi su myaccount.google.com/connections prima di riprovare.

## Sincronizzazione automatica e «Tutto sincronizzato»

In cima ad **Account e sincronizzazione** l'interruttore **Sincronizzazione automatica per tutti i servizi** accende o spegne la sincronizzazione automatica per tutti i servizi collegati insieme. Ogni servizio ha anche un suo interruttore: se lo imposti, quel servizio ignora quello generale (**Segui l'impostazione generale** glielo ridà). Le connessioni fatte prima di questa impostazione mantengono il valore che avevano.

Quando tutto è sincronizzato la scheda del servizio dice **Tutto sincronizzato · ultimo controllo 09:30** e non mostra il pulsante principale **Sincronizza**: compare solo se c'è qualcosa da fare (modifiche non inviate, dati più recenti sul servizio, un errore). **Controlla ora** resta come pulsante discreto per cercare le modifiche fatte su un altro dispositivo.

## Impostazioni

**La prima apertura.** La prima volta che apri Narrarium su un dispositivo, e dopo una nuova versione, l'app deve scaricare i suoi file. Se ci mette più di un attimo, una schermata con un fantasma mostra cosa sta succedendo in tre passi, **Scarico l'app**, **Preparo l'app** e **Apro la pagina**, ciascuno spuntato quando la pagina dice che è fatto, con una barra che non dice mai 100% prima che la prima pagina sia sullo schermo. Tocca il fantasma per cambiargli colore mentre aspetti: non cambia nient'altro. Le aperture successive sono molto più rapide e raramente la mostrano. Se il file dell'app non si riesce a scaricare (connessione debole o assente) la schermata lo dice e **Riprova** ricarica la pagina.

**App e aggiornamenti.** **Impostazioni › App e aggiornamenti** dice quale versione gira su questo dispositivo, quale serve il sito, cosa stanno facendo i file dell'app (installazione, in attesa di te, installati) e quando ha controllato l'ultima volta; **Controlla gli aggiornamenti** guarda subito e risponde a parole, anche quando qualcosa va storto: sei offline, il sito non ha risposto, un file della nuova versione non si è potuto installare (nomina il file e riprova da solo) o il salvataggio prima dell'aggiornamento è fallito (allora **Aggiorna comunque** prosegue, e ciò che non è salvato resta nella copia di lavoro del libro sul tuo dispositivo). Quando una nuova versione aspetta, un piccolo chip **Aggiorna** nella barra in alto riporta l'avviso che avevi chiuso. Premendo **Aggiorna** l'app si copre con una schermata con un fantasmino, «Sto aggiornando l'app»: salva ciò che stavi modificando, scarica ora tutte le pagine della nuova versione (dicendo quanti file sono arrivati), passa alla nuova versione e si riavvia da sola, così dopo ogni pagina si apre subito, anche senza connessione; se non riesce a finire, lo dice e puoi usare l'app e riprovare. **Reinstalla i file dell'app** è la via d'uscita che funziona sempre: cancella i file dell'app che il tuo dispositivo conserva e li carica di nuovo dal sito; i tuoi libri e le impostazioni non vengono toccati. Lo stesso pulsante è nella pagina che compare quando qualcosa non si carica. Se questa pagina dice «Questa pagina usa una versione precedente», una sola pressione di **Ricarica ora** arriva alla nuova versione: l'app la chiede al sito e, se non arriva, reinstalla da sola i file dell'app (e lo dice); offline non cambia nulla, e non passa mai sopra un autopilota che gira qui o sopra ciò che non hai salvato.

**Aspetto.** **Impostazioni › Aspetto** (anche la scheda **Aspetto** nella pagina Impostazioni) permette di scegliere i colori dell'app. Scegli un **Colore primario** (pulsanti, link e anello del focus) e un **Colore secondario** (ciò che è selezionato, evidenziato o sotto il puntatore); va bene qualunque colore: scrivi il suo codice esadecimale (**#0f766e** o **#0f7**), muovi i cursori **Tonalità**, **Saturazione** e **Luminosità**, tocca uno dei dodici colori pronti oppure apri il **Selettore di sistema**. Il tema chiaro e quello scuro restano: usano entrambi i tuoi colori, e l'**Anteprima** li mostra affiancati, anche prima di applicare qualcosa. Scegli lo stato sotto **Colori su questo dispositivo**:

- **Colori predefiniti** sono quelli con cui arriva Narrarium.
- **I colori del mio account** sono salvati con le tue impostazioni: **Applica** li salva e ogni dispositivo del tuo account li mostra (gli altri li ricevono alla prossima sincronizzazione). Un dispositivo con colori propri li mantiene.
- **Colori solo per questo dispositivo** restano in questo browser e non vengono mai sincronizzati: il tuo account e gli altri dispositivi non cambiano. L'editor parte dai colori del tuo account, e non cambia nulla finché non premi **Applica**.

Un colore difficile da leggere non viene mai rifiutato. Il tema lo mostra un po' più scuro (tema chiaro) o più chiaro (tema scuro) di quello che hai scelto, perché il testo resti leggibile, e l'anteprima lo dice sotto ogni tema (per esempio «Colore primario: mostrato come #6e6200», e che è mostrato più scuro nel tema chiaro). Per tornare indietro premi **Usa il predefinito** sotto un colore (una combinazione può averne uno solo dei due), scegli **Colori predefiniti** per questo dispositivo, oppure premi **Cancella questi colori**: dopo la tua conferma si tolgono i colori del tuo account (ogni dispositivo senza colori propri torna a quelli predefiniti) o i colori propri di questo dispositivo (torna a seguire il tuo account). Se i colori non si riescono a salvare nel tuo account (sei offline, per esempio) la pagina lo dice e non cambia nulla.

Configura Integrazioni AI, AI Router, Deep Search, tool Copilot, credenziali GitHub, voce e sincronizzazione repository locale. Le impostazioni libro controllano branch, PAT dedicati, metadati reader/export e destinazioni Drive.

## Migrazione e cancellazione

La pagina migrazione copia i dati cloud Narrarium tra account Google e Microsoft. La cancellazione cloud non elimina i repository GitHub.

## Recupero

Gli strumenti repository forniscono backup ZIP, pull remote-wins, riparazione locale come fonte di verità, reclone e guarigione dei clone incompleti. Mantieni backup GitHub e locali per i progetti importanti.
