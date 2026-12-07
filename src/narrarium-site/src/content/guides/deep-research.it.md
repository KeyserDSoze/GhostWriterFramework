# Ricercatori e Deep Research

I **Ricercatori** rispondono a domande di fatto: come si viveva in un luogo e in un'epoca, come funziona una macchina, che cosa diceva una legge. Il **Ricercatore generale** (Deep Research) c'è sempre, e puoi aggiungere i tuoi (uno storico, uno scienziato, un esperto del tuo universo), ognuno con il suo mandato, le modalità in cui lavora, le fonti che può usare e i suoi limiti. Ogni ricerca che fanno resta in un solo archivio, **Ricerche** nel gruppo **Materiali**, chiunque l'abbia chiesta: tu, il Copilot, il Direttore di un giro editoriale, l'autopilot o un assistente tramite MCP. Un rapporto è una fonte da pesare: non diventa mai canone finché non lo decidi tu.

## Le tre modalità

- **Ricerca approfondita con fonti esterne**: pianifica le interrogazioni, cerca nei fornitori che può usare, e scrive un rapporto da ciò che ha trovato, con le sue fonti.
- **Solo AI, senza web**: il modello risponde da ciò che sa. Non si cerca niente e non si legge nessuna pagina; un modello che cerca nel web da solo non viene mai usato, nemmeno come fallback. Il rapporto dice che non è verificato, e ogni affermazione è qualificata.
- **Le fonti del libro**: legge solo le parti del libro che questo ricercatore può leggere (il canone, la Bibbia e la progettazione, la Sinossi e la trama, le ricerche archiviate, le note, le linee guida), mai il web e mai il manoscritto.

Nessuna ricerca inventa una fonte: una ricerca senza fonti lo dice, e un indirizzo scritto dal modello che non è tra le fonti viene tolto dal testo.

## La pagina Ricercatori

**Ricercatori**, una delle pagine della **Squadra**, elenca i ricercatori del libro. **Dove li modifichi** sceglie il livello: **Questo libro**, la saga del libro, o **Il tuo account (ogni libro)**. Un ricercatore si costruisce a livelli, quello predefinito, poi il tuo account, poi la saga, poi il libro (e un giro può restringerlo ancora); un livello dice solo ciò che cambia. Scegli un ricercatore per leggerlo e cambiarlo:

- **Chi è**: il nome, la descrizione, il mandato (le sue istruzioni, dopo le regole del motore: mai inventare una fonte, tenere i fatti separati dalle ipotesi) e gli ambiti, che il Direttore legge per sceglierlo.
- **Come lavora**: **Modalità in cui lavora** e **Modalità predefinita**.
- **Fonti sul web**: **Tipi di fonte**, **Fornitori che può usare** e **Legge le pagine dei risultati (dove l'host può: il server personale)**.
- **Fonti nel libro**: **Le fonti del libro che può leggere**, e **I segreti del libro**: **Non leggerli mai** o **Leggere ciò che sa l'autore**.
- **Profondità e limiti**: la profondità predefinita e la massima, e **Limiti di una ricerca** (interrogazioni, risultati, fonti, pagine lette, chiamate al modello, costo e tempo).
- **Prompt e modello**: le istruzioni per le interrogazioni e per il rapporto, e la sua **Attività dell'AI Router** (finché non la instradi, segue la rotta di **Deep Research**).
- **Prima di ogni ricerca**: **Procedere senza chiedere**, oppure **Attendere la mia autorizzazione**.

**Nuovo ricercatore** ne avvia uno dalle impostazioni del Ricercatore generale; **Duplica**, **Ripristina il predefinito** (per uno predefinito che hai cambiato) ed **Elimina** (le sue ricerche restano nell'archivio) sono accanto. **Cosa può usare in questo browser** dice quali modalità, fornitori e pagine funzionano qui, e perché gli altri no. Un ricercatore del libro è un file a sé, `researchers/<slug>.md`.

## Fare una ricerca

In **Ricerche**, **Nuova ricerca**: scrivi la domanda, scegli il **Ricercatore** e la **Modalità**, la profondità e il tipo di fonte, poi **Avvia ricerca**. La pagina dice ciò che qui non si usa, e perché. **Approfondisci** fa una nuova ricerca, più profonda, che dice che cosa approfondisce: il primo rapporto resta com'è.

- **Filtra l'archivio** per ricercatore, modalità, stato, giro, capitolo o scena; **Chi l'ha chiesta** tiene **La tua ricerca**, **Chiesta dal Copilot**, **Chiesta dal Direttore** e le altre origini.
- **Da dove viene**, su un rapporto, dice chi l'ha chiesto e perché, il giro e il turno, le domande, le fonti su cui poggia (con ciò che è stato letto di ognuna: il testo del fornitore, la pagina, un estratto, un file del libro), e se è verificato.

Dal Copilot, chiedi con parole tue: «ricerca sulla vita quotidiana nella Roma imperiale», «… senza web» per una ricerca solo AI, «… solo nel libro» per le fonti del libro, «… con il ricercatore Storico» per uno dei tuoi. Un ricercatore spento, o che non lavora nella modalità che chiedi, viene rifiutato prima che parta qualcosa, con il motivo.

## Dove gira una ricerca

- **Nel browser**: Wikipedia, Wikidata, la DuckDuckGo Instant Answer e GDELT, senza chiavi, e Tavily con la tua chiave (**Impostazioni** → **Deep Search**). Un browser non legge le pagine dei risultati (la maggior parte dei siti lo rifiuta): una fonte è il testo del fornitore o il suo estratto, e il rapporto dice quale. Brave Search non si può chiamare da un browser (non lo consente): qui è spento, e la pagina dice perché.
- **Sul tuo server personale**: una ricerca con fonti esterne di un libro che sta sul tuo server si fa lì, e il suo rapporto torna nell'archivio qui (la pagina dice *fatta sul tuo server personale*): Brave Search con la chiave del server (`NARRARIUM_BRAVE_API_KEY`, nell'ambiente del server) e le pagine dei risultati si leggono lì, attraverso la sua rete protetta (mai un indirizzo interno). Una ricerca alla volta per libro, al massimo sei al minuto. Una ricerca solo AI e una sulle fonti del libro girano sempre nel browser.

Non c'è nessun altro servizio di mezzo: nessun proxy o worker di Narrarium. Quando un fornitore non si raggiunge la ricerca lo dice (offline, troppe richieste, troppo lento), mai «nessun risultato».

## Nei giri editoriali

Nella finestra di avvio di un giro editoriale, **Il Ricercatore** lascia che il Direttore chieda ricerche su fatti del mondo (mai sulla trama), con **Richieste di ricerca al massimo** e la profondità. Il Direttore sceglie un ricercatore acceso e una modalità che questo posto sa fare, e fa una domanda precisa: lo scopo, l'epoca e il luogo, i vincoli, le fonti e che cosa vuole in risposta. Prima della chiamata il giro viene salvato come **In attesa della ricerca**; quando la ricerca finisce il giro prosegue, e un giro ripreso più tardi prende il rapporto già salvato invece di chiederlo (e pagarlo) di nuovo.

Un ricercatore impostato su **Attendere la mia autorizzazione** fa aspettare il giro: i suoi dettagli mostrano la richiesta, **Autorizza la ricerca** o **Rifiutala**; rifiutata, il Direttore va avanti senza. Una ricerca che non ha trovato niente, è stata rifiutata, non ha potuto girare o non è riuscita viene detta com'è, e il Direttore decide con quell'incertezza dichiarata, o chiede a te. Ogni domanda si ricerca al massimo una volta in un giro, e la ricerca conta nel budget del giro. Un'alternativa del libro (una sandbox) non fa ricerche.

## I modelli che cercano nel web da soli

In **Integrazioni AI**, ogni modello ha **Cerca nel web da solo**: **Come dice il suo nome** (Narrarium riconosce dal nome i modelli che navigano), **Sì: naviga nel web**, oppure **No: non naviga**. Una ricerca solo AI non usa mai un modello che naviga, nemmeno come fallback: dichiara qui un modello il cui nome non lo dice. Quando sulla rotta non resta nessun modello, la modalità solo AI non viene offerta, con il motivo.

## Quando qualcosa va storto

- *La ricerca non ha trovato nulla*: la domanda può essere troppo stretta per le sue fonti; prova un'altra modalità, un altro tipo di fonte o un altro ricercatore.
- *La ricerca non ha potuto essere eseguita*: nessun modello sulla rotta del ricercatore, o niente che possa usare qui (la pagina dice che cosa); per Brave Search, fai la ricerca di un libro sul tuo server personale, con la sua chiave impostata lì.
- *La ricerca non è stata fatta*: il ricercatore è spento, o aspetta la tua autorizzazione, o la richiesta citava un segreto del libro (una domanda che ne cita uno non viene mai inviata).
- I costi delle ricerche sono nella pagina Costi come *Ricerca*.
