# Scrittura: bozze, testo consolidato e proposte

La prosa di una scena vive come tre cose diverse, una accanto all'altra, e nessuna ne sostituisce un'altra da sola:

- **Bozza di lavoro**: i tuoi appunti, il tuo materiale grezzo, la tua prima stesura, in `drafts/<capitolo>/`. Resta come la scrivi: nessuna proposta la sposta o la sovrascrive.
- **Testo consolidato**: la prosa che il libro ha adesso, le scene di `chapters/`. È ciò che leggono il reader, le esportazioni e i capitoli successivi.
- **Proposte**: nuove versioni che aspettano la tua scelta, tenute a parte in `editorial/candidates/prose/<id>/`: dal Ghostwriter, da un giro editoriale, dall'autopilot, da un'unione o da una riscrittura dai feedback dei lettori.

Il percorso solito va dalla Sinossi allo Script, dallo Script a una bozza e dalla bozza al testo consolidato, ma puoi scrivere tutto a mano, partire da una bozza che hai già, o passare da uno Script direttamente al testo consolidato. Niente qui richiede l'autopilot.

## Le pagine della Scrittura

**Scrittura** → **Manoscritto** elenca ogni capitolo: quelli scritti, quelli che esistono solo come bozze o Script, e quelli solo pianificati nella Sinossi. Ognuno dice quante scene ha, quante con testo consolidato, con una bozza e con uno Script, quante proposte aspettano, il suo stato nella Scrittura e gli aggiornamenti rimasti da fare; **Lavoraci** lo apre, **Sinossi** e **Scripting** aprono lo stesso capitolo negli altri ambienti.

La pagina di un capitolo mostra ogni scena con le sue tre versioni: **Bozza di lavoro**, **Testo consolidato** e **Proposte**, affiancate su uno schermo largo e una sotto l'altra sul telefono. **Modifica la bozza**, **Apri la scena** e **Confronta e scegli** sono su ogni scena, con l'indicazione se il suo Script è consolidato (**Script consolidato**) o solo un suggerimento (**Script non ancora consolidato**). Ogni pagina di un capitolo, editor compresi, appartiene alla Scrittura.

## Chiedere al Ghostwriter

Nella pagina di un capitolo, per tutto il capitolo o per una scena:

- **Genera il consolidato dalla bozza**: il Ghostwriter trasforma la tua bozza di lavoro in prosa finita, scena per scena.
- **Genera una bozza dallo Script**: una prima bozza scritta dallo Script della scena.
- **Genera il consolidato dallo Script**: la prosa scritta direttamente dallo Script.

La finestra dice le scene che scriverà e quale **Ghostwriter** le scrive, come è impostato per quel testo: quello che scegli tu, altrimenti quello impostato sulla scena, sulla bozza della scena, sul capitolo, sulla bozza del capitolo, nella sua voce della Sinossi, quello del libro, il profilo predefinito, il primo profilo del libro. **La tua richiesta (facoltativa)** è che cosa deve tenere, cambiare o provare. Il Ghostwriter legge la tua bozza, lo Script approvato quando c'è, il piano del capitolo nella Sinossi, il suo profilo, la Costituzione, le decisioni e i segreti del libro, e le tue istruzioni persistenti. **Genera la proposta** fa una chiamata per ogni scena e salva ogni scena appena arriva: **Ferma** la interrompe, e ciò che è stato scritto resta, da continuare più tardi con **Continua a scriverla**.

Il risultato è sempre una proposta: né la tua bozza né il capitolo cambiano. Il Ghostwriter legge uno Script solo attraverso il suo riassunto sicuro (vedi la guida *Scripting: gli Script delle scene*), e uno Script conta come approvato solo quando è consolidato così com'è.

## Confrontare e scegliere

Le proposte di un capitolo aspettano nella sua pagina della Scrittura (**Le proposte del capitolo**), nella pagina del capitolo (**Proposte per questo capitolo aspettano la tua scelta**) e nella pagina di una scena. Ognuna dice chi l'ha fatta, con quale Ghostwriter e da che cosa, e confronta, scena per scena, il testo attuale, la proposta e, per una proposta della bozza, la tua bozza di lavoro. La sua barra ha:

- **Tieni il testo attuale**: non cambia niente, e la proposta resta, da scegliere più tardi;
- **Usa la proposta per tutto il capitolo** (**Usa la proposta come bozza di lavoro**, per una proposta della bozza), e su ogni scena **Usa la proposta solo per questa scena** (o **Usala come bozza di lavoro di questa scena**);
- **Lascia scegliere al Direttore**, **Chiedi il parere ai Lettori**, **Rigenera con un prompt** e **Unisci con un prompt** (vedi la guida *Confrontare e unire con un prompt*);
- **Mostra le differenze**, e **Continua a scriverla** per una proposta che si è fermata prima della fine.

**Che cosa succede quando ne usi una.** Dopo che confermi, è una sola modifica del libro: le scene prendono il testo della proposta (tenendo il loro frontmatter), una scena che il capitolo non ha ancora viene creata, i testi precedenti vengono archiviati in `history/prose/`, `plot.md` viene ricostruito dal testo che hai adottato, e lo stato della storia viene segnato da ricostruire. La modifica è elencata tra i **ChangeSet applicati al libro**, nello Studio, dove puoi annullarla. La tua bozza di lavoro non cambia: una proposta della bozza sostituisce la tua bozza solo quando scegli **Sostituisci la mia bozza (quella attuale resta nella cronologia)**, dopo che la pagina ti ha detto che la tua bozza verrebbe sostituita.

## Che cosa ferma una proposta

- Il testo attuale è cambiato dopo che la proposta è stata fatta: riconfrontala (**L'ho riconfrontata con il testo attuale**), o chiedine una nuova.
- Il capitolo è congelato: cambia solo dopo che lo scongeli.
- È stata scritta da bozze della Sinossi che non hai ancora scelto: **Scegli prima le bozze della Sinossi**; una scritta da una bozza che non hai adottato non segue più il piano: **Rifalla**.
- Si è fermata prima che ogni scena fosse scritta: **Continua a scriverla**.
- Dice ciò che dice il capitolo: non c'è niente da scegliere.

## Aggiornare ciò che una modifica ha lasciato

Dopo che usi una proposta, **Da aggiornare dopo le proposte che hai usato** elenca ciò che descrive ancora il testo com'era: i riassunti delle scene, il resume del capitolo e dell'intero libro, lo stato della storia e `plot.md`. **Aggiorna ora** li ricostruisce dal testo consolidato (una chiamata IA per ogni riassunto; il resto si ricostruisce dai riassunti), e **Ferma** conserva ciò che è stato fatto. Lo stato della storia si ricostruisce con `sync_story_state` (lo strumento MCP o la riga di comando). L'elenco è conservato in `editorial/maintenance.yml`, così resta dopo un ricaricamento o su un altro dispositivo.

## Consolidare la prosa

**Consolida** (o **Consolida di nuovo**) nella pagina di un capitolo, o su una scena, fa del testo attuale quello approvato; **Riapri** lo tiene come base. Nessuno dei due tocca una parola del testo (vedi la guida *I tre ambienti*).

## I feedback dei lettori

**Genera bozza dai feedback**, sulle valutazioni dei lettori di un capitolo o di una scena, scrive una proposta accanto al testo attuale, che confronti e usi qui come le altre: né le tue bozze né il capitolo cambiano finché non la usi.

## Libri scritti con una versione precedente

- Proposte che una versione precedente di Narrarium ha scritto nelle tue bozze di lavoro: un avviso lo dice, e **Sposta le proposte fuori dalle bozze** le porta tra le proposte, rimette le tue bozze come le avevi scritte, e lascia com'è una bozza che hai modificato nel frattempo.
- Bozze tenute dentro le cartelle dei capitoli: vedi *File collegati* nella guida *Libri, capitoli e paragrafi*.

## Ghostwriter

Il ghostwriter selezionato è il contratto completo della prosa: il suo profilo definisce voce, stile di scrittura, punteggiatura, tono, ritmo, dialoghi e lessico. Il libro ha un profilo predefinito, e un capitolo, una scena o una voce della Sinossi possono sceglierne un altro.

## Strumenti sulla selezione

Negli editor seleziona un testo e usa il menu della selezione (clic destro, o il pulsante tondo su uno schermo touch) per migliorarlo, riassumerlo o trovare sinonimi; una proposta dell'IA mostra la sua differenza e chiede prima di sostituire qualcosa. Il gruppo **Copilot** dello stesso menu chiede al Copilot di quel passo, o di modificarlo, rigenerarlo o fonderlo con un prompt (vedi la guida *Copilot, Fantasmino e tool*).
