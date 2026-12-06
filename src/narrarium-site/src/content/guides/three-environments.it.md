# I tre ambienti: Progettazione, Scripting e Scrittura

Un libro si lavora in tre ambienti, ognuno con le sue pagine, i suoi stati e il suo risultato approvato. La **Progettazione** pianifica il libro (la descrizione e la Sinossi, capitolo per capitolo); lo **Scripting** dirige ogni scena (il suo Script: eventi, azioni, dialoghi come intenzioni); la **Scrittura** è la prosa (la tua bozza di lavoro, il testo consolidato e le proposte che aspettano te). Il percorso ordinario è Sinossi → Script → bozza → testo consolidato, ma puoi partire da dove vuoi e saltare un passaggio: scrivere la prosa a mano, partire da una bozza che hai già, o far scrivere al Ghostwriter da uno Script. Niente richiede l'autopilot, né l'IA quando lavori da solo; la revisione del libro intero e l'**Audit** valgono per tutti e tre.

## Dove sono

Il menu di un libro ha un gruppo per ogni ambiente: **Progettazione** (**Sinossi**, **Bibbia**, **Studio**, **Rete narrativa**), **Scripting** (**Script per capitolo**) e **Scrittura** (**Manoscritto**). Accanto a loro c'è il gruppo **Memoria**: la **Memoria del libro** e il **Registro delle decisioni** (vedi la guida *La memoria del libro*). La pagina dello Scripting e quella della Scrittura elencano ogni capitolo del libro, le voci della Sinossi come i capitoli già scritti, con il suo stato nei tre ambienti e la via verso i suoi Script o la sua prosa, la sua voce della Sinossi e le sue istruzioni persistenti. Ogni pagina di un capitolo appartiene alla Scrittura.

In cima a ogni pagina di un ambiente il selettore (**Progettazione**, **Scripting**, **Scrittura**) ti porta allo stesso capitolo in un altro ambiente: dagli Script del capitolo 3 alla sua prosa, dalla sua prosa alla sua voce della Sinossi. Sul telefono sono tre pulsanti uguali, larghi quanto lo schermo.

## Lo stato di un'unità

Un'unità è ciò che un ambiente approva: in Progettazione la descrizione del libro e ogni voce della Sinossi, nello Scripting gli Script di un capitolo e di ogni scena, nella Scrittura la prosa di un capitolo e di ogni scena. Ognuna dice a parole a che punto è: **Da progettare**, **In progettazione**, **In review**, **In attesa di decisione**, **Consolidato** o **Riaperto** (nello Scripting *Script da scrivere* e *Script in lavorazione*, nella Scrittura *Da scrivere* e *In scrittura*). Accanto allo stato un'unità può dire **Cambiato dopo il consolidamento**, **Forse superato: ciò da cui nasce è cambiato**, **La sua progettazione è riaperta** o **Una proposta attende**.

Un'unità si approva per consolidarla, e **Consolidato** è lo stato in cui si trova allora. Consolidare non è congelare né bloccare: dice quale versione è quella approvata. Approvare una voce della Sinossi non approva né i suoi Script né la sua prosa, e riaprire uno Script non cancella nessuna prosa. Le due approvazioni hanno parole proprie: una voce della Sinossi (in Progettazione) si approva con **Approva la voce della Sinossi**, gli Script di un capitolo (nello Scripting) con **Approva gli Script del capitolo**.

## Approvare e riaprire

- **Nella Sinossi**: il riquadro **Approva le voci della Sinossi** dice che cosa vuol dire approvare, quante voci sono consolidate, quali sono pronte e che cosa trattiene le altre (una bozza della Sinossi che aspetta la tua scelta nello Studio, modifiche non salvate, una voce vuota); **Approva le N voci pronte** le elenca e le approva quando confermi. Ogni scheda ha **Approva** (o **Approva di nuovo**, per una voce riaperta o cambiata nel frattempo) e **Riapri**; una scheda che non si può ancora approvare dice perché accanto. Per scegliere a mano spunta le caselle di più voci, o **Seleziona le voci mostrate**, poi **Approva le voci selezionate** o **Riapri le voci selezionate**: ogni gruppo si conferma prima. **Stato** filtra le schede (**Tutte le voci**, **Da approvare**, gli stati qui sopra). Dopo un'operazione su più voci la pagina elenca cosa è successo a ognuna.
- **Nello Scripting**: l'hub dice quanti capitoli hanno la voce della Sinossi consolidata e, finché alcuni non ce l'hanno, mostra lo stesso riquadro, con la strada verso le voci da approvare nella Sinossi; **Genera gli Script delle scene per ogni capitolo consolidato** funziona appena ce n'è almeno uno. Nella pagina di un capitolo, **Approva la voce della Sinossi** approva la sua voce in Progettazione; **Approva gli Script del capitolo**, **Approva di nuovo gli Script del capitolo** e **Riapri gli Script del capitolo**, e **Approva lo Script** o **Riapri lo Script** su ogni scena, sono dello Scripting.
- **Nella Scrittura**, nella pagina di un capitolo: **Consolida**, **Consolida di nuovo** e **Riapri**, per il capitolo e per ogni scena.

**Che cosa succede.** La versione attuale diventa quella approvata, e viene conservata come base di riferimento: i registri sono in `editorial/consolidation/<livello>.yml` (lì si scrive solo ciò che è consolidato o riaperto; gli altri stati si ricavano dal libro), le basi accanto. Una voce consolidata della Sinossi è in sola lettura finché non la riapri. **Riapri** tiene l'ultima versione consolidata come base e segna come forse superato ciò che ne dipende. Quando ogni voce della Sinossi seguita dal piano dell'autopilot è consolidata così com'è, l'autopilot la prende come la tua revisione della Sinossi.

**Che cosa non si fa mai.** Consolidare e riaprire non toccano mai il testo, una decisione bloccata, un capitolo congelato, uno Script o una bozza. Un'unità vuota, illeggibile o cambiata da quando l'hai letta resta com'è, e la pagina dice perché («lasciato com'è: è cambiato da quando l'hai letto (ricarica la Sinossi)»). Quando i registri di un ambiente non si riescono a leggere non vengono mai sovrascritti: la pagina dice di correggere prima `editorial/consolidation/<livello>.yml`.

## Istruzioni persistenti

Un'istruzione persistente è ciò che ogni agente e ogni strumento devono continuare a fare su un'unità, ogni volta, finché non la cambi: «Mira non alza mai la voce in questo capitolo». I riquadri **Istruzioni persistenti** sono nella Sinossi (**Istruzioni persistenti per tutto il libro**, e sotto ogni voce), su ogni capitolo delle pagine dello Scripting e della Scrittura, nella pagina di un capitolo in ogni ambiente, e nelle pagine di un capitolo e di una scena, accanto ai loro editor.

**Aggiungi un'istruzione**, scrivila, scegli in **Vale per** a che cosa si applica (tutto il libro, tutta la Sinossi, questo capitolo in ogni ambiente, lo Script di questo capitolo, questa scena, il draft di lavorazione, la prosa consolidata) e **Salva l'istruzione**. **Modifica** conserva la versione precedente nella sua storia; **Disattiva** e **Riattiva** la spengono e la riaccendono senza cancellarla. Sono salvate in `editorial/instructions.md`.

Chi le legge: l'autopilot, ogni agente di un giro editoriale, il Ghostwriter, il Brainstormer, le scelte del Direttore, l'assistente della Sinossi, le azioni IA degli editor e il Copilot (le cui proposte elencano le istruzioni che valgono). Vengono dopo la Costituzione e le decisioni bloccate: quando un'istruzione contraddice un blocco, il riquadro mostra il conflitto prima di salvare, e **Salvala comunque (il blocco vince comunque)** la conserva con il blocco che prevale. Una richiesta occasionale (un prompt, l'obiettivo di un giro) non diventa mai un'istruzione da sola.

## Rigenerare una voce con un prompt

Nel menu delle azioni IA di una scheda della Sinossi, **Rigenera con un prompt…** (e **Rigenera l'idea con un prompt…**, accanto all'idea del libro) chiede al Brainstormer, una volta sola, una nuova versione di quella voce: scrivi che cosa deve cambiare e scegli **Genera la proposta**. Il risultato è una proposta accanto alla voce attiva, che confronti nello Studio (**Confrontala nello Studio**) e usi oppure no: non parte nessun autopilot e niente cambia finché non scegli. Spunta **Conservalo anche come istruzione per questo capitolo** (o **Conservalo anche come istruzione per tutta la Sinossi**) per tenere il prompt anche come istruzione; altrimenti vale solo per questa proposta. La proposta di una voce consolidata si può adottare solo dopo averla riaperta.

## L'autopilot sulle unità scelte

L'autopilot può lavorare solo su alcuni capitoli, solo in alcuni ambienti, e lasciare ogni altro capitolo esattamente com'è. Apri **Configurazione** → **Unità scelte** (**Lavora sulle unità scelte**), oppure seleziona dei capitoli nella Sinossi e scegli **Autopilot sulla selezione**, che la apre con quei capitoli e la Progettazione già scelti.

- **Fasi**: Progettazione, Scripting e Scrittura, oppure **Intero ciclo**. Ogni fase si pianifica quando quella prima è finita, dal consolidamento di ogni unità.
- **Capitoli**, e in Progettazione **La descrizione del libro (Progettazione)**.
- **Il tuo prompt (facoltativo)**: l'obiettivo di ogni giro della selezione, mai un'istruzione persistente.
- **Chi lavora** (tutta la squadra editoriale, o una stanza snella), **Lettori che giudicano (l'obiettivo di qualità)**, **Giri** (fino a, o esattamente), l'obiettivo di qualità (il voto dei lettori, da 1 a 10), **Chiamate per giro (budget)** e **L'ultimo giro termina con la decisione finale del Direttore**; **Diversamente per una fase** dà a una fase i suoi giri e il suo obiettivo.
- **Decisione finale**: tua (le proposte aspettano te, e consolidi tu) o del Direttore (applica ciò che è valido e lo consolida).
- **Quando il progetto di un capitolo non è consolidato**: aspetta (il predefinito: i suoi Script e la sua prosa non vengono lavorati), lavora in sandbox sulle proposte in attesa (superate se le rifiuti), oppure lavora comunque sulla versione attiva. Una proposta che aspetta la tua scelta non è mai presa come canone approvato.
- **Lavora anche sulle unità consolidate (quello che si fa per loro resta una proposta)**: senza, un'unità consolidata viene saltata.

**Prepara il piano** mostra che cosa avrà ogni capitolo e perché uno resta in attesa (consolidato, congelato, una proposta che già aspetta te, un progetto non consolidato…), con i giri e le chiamate che farà. Quando qualcosa verrebbe applicato senza la tua scelta, una casella ti chiede di confermarlo. **Avvia l'autopilot (N giri)** lo avvia; seguilo in **In diretta** e nello Studio.

## Quando qualcosa va storto

- *Il libro è cambiato mentre il piano veniva preparato*: scegli **Preparalo di nuovo**.
- *Niente da fare con queste scelte: ogni unità è in attesa*: il piano dice perché per ognuna; cambia le scelte o consolida ciò che le altre aspettano.
- *I consolidamenti … non si riescono a leggere* o *Le istruzioni non si riescono a leggere*: correggi il file che il messaggio nomina; fino ad allora non viene sovrascritto niente.
- Un server personale troppo vecchio non avvia nulla per il libro: aggiornalo (vedi *Server personale* nella guida *Autopilot, direttore e server personale*).
