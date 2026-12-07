# La memoria del libro

La **Memoria del libro** è uno stato vivo e compatto dei *fatti* del tuo libro, tenuto dalla macchina. Dice chi sono ora i personaggi, quali fili sono aperti, cosa è stabilito, la cronologia e le regole di stile, così gli agenti (il Direttore, il Brainstormer, i Provocatori, i Guardiani, i lettori) leggono duemila token invece dell'intero libro. Ogni voce dice da dove viene: un capitolo, una scena, una decisione bloccata.

Sta nel gruppo **Libro** del menu; il **Registro delle decisioni** è una pagina della **Progettazione**. Sono due cose diverse:

- la **Memoria del libro** è lo stato dei fatti: *cosa è vero del libro adesso*;
- il **Registro delle decisioni** (la memoria editoriale) è la storia delle proposte: *chi ha proposto cosa, e cosa se ne è deciso*.

La memoria non è nemmeno la **descrizione del libro**. Quella è tua, nella Sinossi. La memoria parte da lì e può solo *proporne* una migliore, come bozza della Sinossi che tieni, usi o scarti come ogni altra.

## Cosa contiene

Sette sezioni, ciascuna con un budget fisso, così resta piccola:

- **Premessa**, dalla descrizione del libro;
- **Personaggi ora**, come sono all'ultimo capitolo;
- **Fili aperti e promesse**, finché non sono risolti;
- **Fatti stabiliti**;
- **Cronologia**;
- **Regole di stile**;
- **Decisioni bloccate**, una voce per ogni decisione bloccata della Bibbia, con il suo id (le idee del registro non vengono mai copiate).

Si forma dai riassunti dei capitoli (i resume che l'app già tiene), dalle decisioni bloccate, dalla Costituzione, dalla descrizione e dall'indice del canone: mai dal testo grezzo dei capitoli.

## Sempre attiva

Non c'è un interruttore. Dopo che un capitolo è approvato, i riassunti sono aggiornati, una bozza della Sinossi è usata, una decisione è bloccata, il progetto cambia o un giro editoriale finisce, un modello economico legge solo ciò che è cambiato e propone una piccola modifica: aggiungere una voce, cambiarne una, toglierne una. La memoria non viene mai riscritta per intero, tranne quando premi **Ricostruisci da zero**. Ogni aggiornamento è un commit, con la sua voce nel **Registro degli aggiornamenti**: l'evento, cosa è cambiato e quanto è costato. I riassunti hanno un hash, così l'app sa esattamente cosa è invecchiato.

## La tua parola vince

Nella pagina puoi **Modificare** una voce (diventa tua), **Fissarla**, **Escluderla** o **Aggiungerne** una:

- una voce che hai **fissato**, scritto o modificato non viene mai toccata da un aggiornamento e sopravvive a una ricostruzione;
- una voce che hai **escluso** non viene mai detta a un agente né aggiunta di nuovo;
- le tue modifiche sono registrate come tue.

La sezione **Decisioni bloccate** la tiene il motore: cambia le decisioni nella Bibbia.

## Segreti

La memoria è dell'autore e conosce i segreti. Una voce che dipende da un segreto è segnata con il capitolo dal quale un lettore può saperlo (**Segreto: un lettore può saperlo dal capitolo N**, oppure **solo tu puoi saperlo** quando nessun capitolo lo rivela). Gli agenti con l'accesso dell'autore (il Direttore, il Brainstormer, gli auditor che vedono i segreti) ricevono la tua vista della memoria; i Provocatori, i Guardiani senza segreti e i lettori simulati ricevono la vista *a un capitolo*: solo ciò che un lettore può sapere alla fine di quel capitolo, mai un segreto prima del suo `known_from` o `reveal_in`, e mai una voce di un capitolo successivo. Se un segreto si sposta, si spostano anche i segni, senza modello.

## Due misure

La stessa memoria si dà in due misure: **compatta** (circa duemila token, quella che leggono quasi tutti gli agenti) ed **estesa**, con il dettaglio. La pagina mostra la dimensione di entrambe. Una voce dice se appartiene a quella compatta.

## Il budget

Gli aggiornamenti costano poco, e puoi comunque metterci un tetto. In **Budget** fissi un **limite mensile** e un **limite di un aggiornamento**, nella valuta delle tue impostazioni; vuoto vuol dire nessun limite. Vedi cosa hanno speso gli aggiornamenti questo mese, l'ultimo aggiornamento e, se un limite li ha fermati, di quanti eventi la memoria è **indietro**. Quando il limite è raggiunto la memoria smette di aggiornarsi, dice di quanto è indietro e riprende il mese dopo, quando alzi il limite o quando premi **Aggiorna ora**. Un limite non blocca mai la tua scrittura né una corsa.

## Ricostruisci da zero

**Ricostruisci da zero** chiede al modello di costruire di nuovo la memoria da tutti i riassunti. Prima di partire vedi una stima di cosa legge e di quanto costa, e confermi. Ciò che hai fissato, scritto o escluso resta. È l'unica volta che la memoria viene riscritta per intero, e il suo costo conta nel mese.

## Per i tuoi altri strumenti

Un client collegato all'MCP del libro legge la memoria con `book_memory`: la tua vista senza argomenti, o la vista a un capitolo con `chapter`; `size` è `compact` o `extended`. Vedi la guida *Server MCP di un libro*.
