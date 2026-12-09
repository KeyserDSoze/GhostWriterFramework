# Confrontare e unire con un prompt

Lo stesso confronto serve a ogni livello del libro: una bozza della Sinossi nello Studio (**Bozze della Sinossi**), una proposta degli Script nello Scripting (**Confronta**), una proposta della prosa nella Scrittura (**Confronta e scegli**), e le alternative di un giro di Brainstorming (**Confronta le alternative**). Su uno schermo largo la versione attuale è a sinistra e la proposta a destra, capitolo per capitolo o scena per scena; sul telefono l'attuale è sopra e la proposta sotto, con ogni pulsante a portata di mano. Ogni proposta dice da dove viene, il prompt con cui è stata fatta, a che punto è e che cosa è cambiato.

## La barra delle azioni

Sotto ogni confronto la stessa barra ha sei scelte. Le loro parole seguono il livello: nella Sinossi **Tieni l'attuale** e **Usa la bozza**, nella prosa **Tieni il testo attuale** e **Usa la proposta per tutto il capitolo**, in un giro di Brainstorming **Metti da parte B** e **Adotta B**.

- **Mantieni l'attuale**: non cambia niente e non si chiama nessuna IA; la proposta resta, segnata come tenuta da parte, e si può ancora usare.
- **Usa la proposta**: la proposta sostituisce la versione attuale, che viene archiviata e si può ripristinare. Nessuna IA viene chiamata; una proposta fatta su una versione cambiata nel frattempo, una che va contro una decisione bloccata e un capitolo congelato vengono rifiutati con il motivo.
- **Fai scegliere al Direttore** (nella Sinossi e nella prosa **Lascia scegliere al Direttore**): una vera chiamata. Il Direttore legge le due versioni senza sapere quale è nel libro, con il contesto e la rubrica del livello, e sceglie con le sue ragioni; la sua scelta resta registrata, e si applica solo quando lo dici tu, o da sola solo dove l'hai delegata.
- **Chiedi il parere ai Lettori**: ogni lettore simulato giudica le due versioni da solo, alla cieca (senza sapere quale è del libro né chi le ha scritte), con i criteri del livello; non cambia niente. **Che cosa hanno detto i lettori** dà ogni criterio, chi ha preferito quale, e la **Migliore versione valida**: una versione che rompe un tuo blocco non è mai la migliore, qualunque siano i suoi voti.
- **Rigenera con un prompt**: scrivi **Che cosa deve cambiare**, poi **Rigenera**. Si fa una nuova proposta dalla stessa base; la precedente resta, segnata come sostituita, e il prompt resta con la nuova.
- **Unisci con un prompt**: vedi sotto.

La barra è una sola fermata del tasto Tab: le frecce, Home e Fine si muovono tra i suoi pulsanti. Sul telefono i suoi pulsanti stanno uno sotto l'altro, larghi quanto lo schermo.

## Unire con un prompt

**Unisci con un prompt** apre il suo modulo: **A, da unire a questa proposta (B)** sceglie A (la versione attuale, o un'altra proposta dello stesso capitolo o della stessa scena), **Come unire** è **Dico io che cosa tenere di A e di B** (allora scrivi **Che cosa tenere di A e di B**: «tieni la notte di B e le barche scomparse di A») oppure **Lascia scegliere al sistema, in modo creativo** (con **Un desiderio (facoltativo)**), e in Progettazione e in Brainstorming **Chiedi idee anche al Brainstormer**. **Unisci** la avvia.

Che cosa succede: il Direttore confronta A e B, legge il tuo prompt e scrive le sue istruzioni; il Brainstormer aggiunge le sue idee quando le hai chieste; il Ghostwriter scrive una terza versione, C (una voce della Sinossi, uno Script valido, o la prosa scena per scena); dei controlli che nessuna risposta può scavalcare guardano le tue decisioni bloccate, le frasi da evitare e, per uno Script, la sua sintassi; poi il Direttore controlla la C che è stata davvero scritta, con al massimo una correzione. C è una nuova proposta accanto ad A e a B, che non cambiano: confrontala, usala, tieni la versione attuale, o unisci di nuovo.

**Da dove viene questa versione**, su C, dice da che cosa è stata unita, il tuo prompt, le istruzioni del Direttore (che cosa tenere di A, di B, i vincoli) e il suo controllo: **Validata dal Direttore**, oppure **Non validata: usala solo se sei d'accordo**, e allora usarla chiede **Usala comunque**. Il Direttore non sblocca mai ciò che hai bloccato: un'unione che andrebbe contro un blocco si ferma prima che venga scritto qualcosa, e la scelta resta a te. Se A, B o la versione attuale sono cambiate mentre C veniva scritta, C resta ma va confrontata di nuovo prima di usarla. Le unioni, le rigenerazioni e i confronti dei lettori sono registrati in `editorial/merges/`, `editorial/regenerations/` ed `editorial/comparisons/`.

## Riprendere ciò che si è fermato

Un'unione, una rigenerazione o una lettura dei lettori possono fermarsi a metà: una scheda chiusa, una pausa, un errore dell'IA. **Interrotte a metà** le elenca dove stanno, con il prompt e le risposte già salvate; **Riprendi** va avanti dal passo successivo, e ciò che è stato salvato (le istruzioni del Direttore, una scena, il giudizio di un lettore) non viene mai chiesto di nuovo. Una salvata da pochi istanti e non fallita potrebbe essere ancora in corso in un'altra scheda: **Riprendi** viene offerto un minuto e mezzo dopo il suo ultimo salvataggio. Una le cui versioni sono cambiate nel frattempo non prosegue su quelle nuove: resta, segnata come fatta su versioni cambiate.

## Le alternative di un giro di Brainstorming

Nello Studio, apri i **Dettagli** di un giro di Brainstorming: **Confronta le alternative** mette due sue versioni una accanto all'altra (**Versione A** e **Versione B**: le versioni dei suoi turni, la proposta del giro, e ciò che ne hai unito o rigenerato), con il loro riassunto e le loro proposte. La barra ha **Metti da parte B**, **Adotta B**, **Fai scegliere al Direttore** (il Direttore legge la tua Costituzione, le tue decisioni bloccate e le tue istruzioni; **Adotta la scelta del Direttore** applica la sua scelta), **Chiedi il parere ai Lettori**, **Rigenera con un prompt** e **Unisci con un prompt**.

Adottare un'alternativa fa delle sue proposte idee accettate della memoria del libro (`bible/ideas.yml`), in una sola voce che nomina il giro: niente della Sinossi o della prosa cambia, e adottarla di nuovo non cambia nulla. Si può mettere da parte solo una proposta fatta qui; una versione del giro resta nel giro.

## Che cosa non si fa mai senza di te

Niente viene applicato da solo: una proposta aspetta la tua scelta, a meno che tu non abbia lasciato decidere il Direttore in anticipo (in un giro editoriale, o in **Piano del pilota**), e allora solo una versione valida, completa, non superata e rispettosa dei tuoi blocchi. Una decisione bloccata, un capitolo congelato e la tua bozza di lavoro non vengono mai scavalcati. **Mantieni l'attuale** non chiama mai l'IA alle tue spalle.

## Quando qualcosa va storto

- *A, B o la versione attuale sono cambiate mentre C veniva scritta*: confronta di nuovo C prima di usarla, o unisci di nuovo.
- *Il Direttore non ha unito, la scelta è tua*: i motivi dicono che cosa si è messo in mezzo (spesso un blocco); scegli tu, o cambia il prompt.
- *I lettori non hanno potuto giudicare*: la riga di ogni lettore dice perché; ciò che hanno detto gli altri resta.
- Il Direttore, i lettori, una rigenerazione e un'unione spendono chiamate all'IA: seguono le rotte dell'**AI Router** (del Direttore, dei lettori, del Brainstormer, del Ghostwriter e **Merge di due versioni**) e sono registrati nei costi.
