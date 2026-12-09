# Scripting: gli Script delle scene

Uno Script è la regia di una scena, non la sua prosa: gli eventi in ordine, le azioni e le reazioni, i dialoghi come intenzioni (con il loro tono e il loro sottotesto, e le parole esatte solo dove le fissi tu), il punto di vista, il luogo e il tempo, ciò che si scopre e ciò che si tace, gli indizi e i richiami, ciò che la scena deve, non deve e può fare, e lo stato al suo inizio e alla sua fine. Il Ghostwriter ne scrive la prosa. Ogni Script è un file del libro, `scripts/<capitolo>/<scena>.md`, nel formato di Script che Narrarium ha sempre usato (legge così come sono gli Script di ogni versione precedente); lo Scripting è facoltativo: un libro senza Script si scrive come prima.

## Le pagine dello Scripting

**Scripting** elenca ogni capitolo, scritto o solo pianificato nella Sinossi, con il suo stato nei tre ambienti. Apri un capitolo per vedere, in una sola pagina, tutto dei suoi Script:

- **La voce della Sinossi** del capitolo (**Mostra la voce**, **Apri in Progettazione**), e se è consolidata in Progettazione: gli Script tratti da una voce non consolidata potrebbero dover seguire i suoi cambiamenti. Finché non lo è, **Approva la voce della Sinossi** la approva lì (in Progettazione: diventa la base degli Script e della prosa del capitolo), a meno che una bozza della voce aspetti la tua scelta nello Studio;
- ogni scena, in ordine e ben separata, con il suo Script (**Mostra lo Script**, o **Mostra tutti gli Script** per tutte), il suo stato, i suoi problemi, e che cosa è stato della sua prosa (**Ancora nessuna prosa**, **Prosa scritta**, **La sua prosa potrebbe non seguire più questo Script**);
- le **Proposte** dei suoi Script e le **Valutazioni** dei lettori e del Direttore.

Un capitolo solo pianificato nella Sinossi funziona allo stesso modo: i suoi Script si scrivono nella sua cartella prima che esista la sua prosa. **Apri la prosa (Scrittura)** porta allo stesso capitolo nella Scrittura.

## Modificare uno Script

**Modifica qui** apre l'editor sotto la scena (oppure, in **Altro**, **Apri nella pagina della scena**, per una scena scritta). Non serve conoscere la sintassi: in **Blocchi** ogni blocco è una scheda (una scena, un evento, un dialogo, un segreto, gli obblighi, uno stato…) con i suoi campi, e **Aggiungi blocco** o **Aggiungi dentro** ne aggiunge uno; **Testo** mostra lo stesso documento come testo, per chi preferisce scriverlo (la sua sintassi è nel documento di riferimento *The Script format*, in inglese). Le due viste sono lo stesso documento: passare dall'una all'altra non perde mai nulla, e un blocco o un attributo che l'editor non conosce resta com'è.

- Il menu di un blocco (il suo pulsante **⋯**, un clic destro, Maiusc+F10 o il tasto del menu contestuale) ha i suoi spostamenti (su, giù, dentro o fuori dal blocco sopra), **Duplica**, **Elimina**, **Aggiungi dopo** e **Blocca (dell'autore: gli agenti lo lasciano com'è)**. Su un blocco, Alt+↑/↓ lo spostano, Alt+→/← lo portano dentro o fuori dal blocco sopra, Ctrl+D lo duplica e Canc lo elimina.
- **Problemi dello script** elenca i problemi per riga, e ognuno ti ci porta; **Annulla** e **Ripeti** vanno avanti e indietro, una modifica di blocco alla volta.
- Una nota e un commento dell'autore non vengono mai inviati al Ghostwriter, e una verità dell'autore non finisce mai sulla pagina.
- **Salva lo Script** lo salva insieme al registro degli Script (`state/script-ledger.md`), in un solo commit. Uno Script che avrebbe problemi che prima non aveva non viene salvato, e un file il cui frontmatter non si legge resta esattamente com'è. Quando la struttura di uno Script non è chiara i suoi blocchi non si possono cambiare uno per uno: **Modifica come testo**.

Le azioni IA di un blocco sono nel suo menu: **Rigenera questo blocco con un prompt** (il nuovo blocco si vede prima che sostituisca qualcosa, **Usalo** o **Scarta**, e si può annullare), **Spiega questo blocco**, **Chiedi al Direttore di questo blocco** e **Chiedi ai Lettori di questo blocco**. Un blocco bloccato resta com'è per ogni agente. Nella pagina della scena, **Genera con AI** ricostruisce uno Script dalla bozza o dal testo della scena.

## Generare gli Script delle scene

Nella pagina di un capitolo l'azione principale è **Scrivi gli Script con la squadra editoriale**: la squadra editoriale che scegli (quella predefinita è già scelta e il giro è raccontato a parole) discute, scrive, vota e decide, e gli Script arrivano col voto dei lettori («Lettori 8,7 · 3 voti · Direttore 8,5») sul capitolo e su ogni proposta. **Chiedi ai lettori** dà un voto agli Script che non ne hanno. Accanto, **Veloce: solo il Ghostwriter** (senza voto) chiede al solo Ghostwriter (niente autopilot, niente lettori, niente Direttore) di scrivere gli Script dalla voce della Sinossi, dal canone, dalla rete narrativa, dalle tue istruzioni persistenti e dalle regole dei segreti. Scegli **Quali scene** (**Le scene senza Script**, tutte le scene, o una sola) e, se vuoi, **Cosa chiedi (facoltativo)**, poi **Genera**. Una scena ha anche i suoi **Scrivi il suo Script** e **Rigenera con un prompt**. Nella pagina dello Scripting, **Genera gli Script delle scene per ogni capitolo consolidato** fa una proposta per ogni capitolo la cui voce della Sinossi è consolidata, per le sue scene senza Script, e dice che cosa è successo a ogni capitolo.

Quello che torna è una proposta: nessuno Script viene sovrascritto e nessuna prosa viene scritta. Quando la voce della Sinossi non è consolidata, la finestra lo dice prima che tu cominci.

## Proposte: confrontare e scegliere

Una proposta di Script (del Ghostwriter, di un giro di Scripting, di un'unione, del Copilot…) vive separata dagli Script, in `editorial/candidates/script/<id>/`. **Proposte** le elenca con il punto in cui è ognuna: **In attesa della tua scelta**, **Gli Script sono cambiati da allora: confrontala di nuovo**, **Usata**, **Mantenuto l'attuale**, **Scartata**, **In scrittura** o **Non riuscita**. **Confronta** mostra la proposta accanto agli Script attuali (una sopra l'altra sul telefono): ogni scena accoppiata con la sua, secondo l'identificativo stabile della scena, i blocchi segnati come uguali, cambiati, spostati, aggiunti o tolti, le scene che aggiunge e un ordine diverso delle scene. Una scena che la proposta non ha tiene il suo Script.

La barra del confronto ha **Mantieni l'attuale**, **Usa la proposta**, **Fai scegliere al Direttore**, **Chiedi il parere ai Lettori**, **Rigenera con un prompt** e **Unisci con un prompt** (vedi la guida *Confrontare e unire con un prompt*). Usare una proposta cambia gli Script e il registro degli Script in un solo commit e archivia gli Script precedenti in `history/scripts/`; i blocchi che hai bloccato non si perdono mai. Uno Script consolidato viene sostituito solo dopo che confermi (**Usala**), e la sua base resta. Usare degli Script non scrive mai prosa: la prosa che li seguiva viene segnata come forse superata.

## Lettori e Direttore

**Chiedi parere ai Lettori** e **Chiedi al Direttore**, in **Altro** del capitolo o di una scena, giudicano gli Script così come sono e non cambiano niente: le risposte arrivano in **Valutazioni**. Ai lettori simulati si spiega che cos'è uno Script, e lo giudicano come la regia di una scena, mai sulla rifinitura di una prosa che non ha, su nove criteri: **Eventi**, **Messa in scena**, **Coerenza**, **Ritmo**, **Chiarezza**, **Tensione**, **Dialoghi come intenzione**, **Credibilità** e **Progressione emotiva**. Un lettore non incontra mai un segreto che il testo non può ancora rivelare.

## I giri di Scripting

**Avvia un ciclo di Scripting** (in **Altro** del capitolo; oppure, nello Studio, **Nuovo giro editoriale** con **Script di una scena** o **Script di un capitolo**) fa lavorare la stanza sugli Script a giri: il Brainstormer propone come sviluppare le scene, ogni Provocatore propone le sue alternative, i Guardiani difendono ciò che funziona e gli rispondono, il Ghostwriter scrive uno Script che si può leggere e verificare, i lettori lo giudicano con la rubrica qui sopra, gli auditor lo controllano (sintassi e riferimenti, continuità, segreti, obblighi, semine e ricompense), e il Direttore decide e dice che cosa deve fare il giro successivo. **Come** sceglie se crea, completa solo ciò che manca, rivede, affina, riscrive o solo valuta; i giri possono essere fino a un numero o esattamente quel numero, con una decisione finale nell'ultimo. Il risultato è una proposta in **Proposte**, e l'elenco dei giri ci porta con **Confronta nello Scripting**.

## Approvare, riaprire e passare alla prosa

**Approva gli Script del capitolo** (o **Approva lo Script** su una scena) consolida gli Script attuali: sono quelli approvati; **Riapri gli Script del capitolo** (o **Riapri lo Script** su una scena) li tiene come base e lascia come sono le bozze e la prosa (vedi la guida *I tre ambienti*). Quando la voce della Sinossi cambia dopo che gli Script ne sono stati tratti o sono stati consolidati, la pagina dice che potrebbero essere superati: niente viene riscritto da solo.

Dagli Script si va avanti nella Scrittura: **Genera una bozza dallo Script** e **Genera il consolidato dallo Script** (vedi la guida *Scrittura: bozze, testo consolidato e proposte*). Il Ghostwriter riceve dello Script un riassunto sicuro: la regia della scena e solo ciò che la scena può sapere. Un segreto che il lettore non può ancora conoscere gli arriva come un vincolo (ciò che la pagina può mostrare, gli indizi da seminare, le parole da non scrivere mai), mai con la sua verità; le note e i commenti dell'autore non vengono mai inviati. Uno Script conta come approvato solo quando è consolidato così com'è.

## Script scritti fuori dall'app

L'app e il server personale tengono aggiornato il registro degli Script a ogni Script che scrivono. Quando cambi i file di `scripts/` fuori da loro (a mano, o con un altro strumento), esegui `sync_script_ledger` (o `npm run sync:script-ledger -- <libro>`) e leggi gli errori e gli avvisi che segnala.

## Quando qualcosa va storto

- *Lo script non è stato salvato: ha problemi che prima non aveva*: apri **Problemi dello script**, correggi le righe che nomina e salva di nuovo.
- *Gli Script sono cambiati dopo questa proposta: confrontala di nuovo prima di usarla*: gli Script che sostituirebbe sono stati modificati nel frattempo; confrontala di nuovo, o rigenerala.
- *Nessuna proposta è stata creata* o *Niente da generare*: la finestra dice perché (nessun modello sulla rotta del Ghostwriter, niente da scrivere, ogni scena ha già uno Script).
- I lettori o il Direttore non cambiano mai uno Script: ciò che dicono è in **Valutazioni**.
