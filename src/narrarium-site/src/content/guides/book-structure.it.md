# Libri, capitoli e paragrafi

Il file root **book.md** contiene metadati e descrizione del libro. I capitoli vivono in **chapters/<numero-slug>/** e ogni paragrafo definitivo è un file Markdown numerato.

## Capitolo

Un capitolo contiene metadati, paragrafi definitivi ordinati, eventuale override dello stile, resume e valutazione.

## Paragrafo

Un paragrafo o scena contiene frontmatter e body di prosa definitivo. La pagina paragrafo si apre in modalità reader; passa a Modifica per cambiare metadati e prosa. Tornando al reader scegli se salvare o scartare le modifiche.

## File collegati

I paragrafi possono avere script, bozze, valutazioni, valutazioni lettore e asset immagine. Riordino e cancellazione aggiornano i percorsi gestiti.

Le bozze stanno in `drafts/<capitolo>/`. Un libro che ne tiene ancora qualcuna in un posto più vecchio dentro le cartelle dei capitoli (`chapters/<capitolo>/drafts/`, o `chapters/<capitolo>/draft.md`) lo dice sopra i suoi capitoli, con quante sono e dove va ciascuna: **Spostale** le sposta tutte in un solo commit, conservandone i nomi (un nome già preso riceve `-from-chapter-folder` accanto alla bozza che c'è, che non viene mai sovrascritta).

## File editoriali

Oltre al testo, un libro conserva il lavoro intorno al testo in cartelle sue, così viaggia con il libro:

- `scripts/<capitolo>/`: gli Script delle scene, e `state/script-ledger.md` il loro registro;
- `editorial/candidates/synopsis/`, `editorial/candidates/script/` ed `editorial/candidates/prose/`: le bozze della Sinossi e le proposte che aspettano la tua scelta;
- `editorial/consolidation/`: ciò che è consolidato o riaperto in ogni ambiente, con le sue basi; `editorial/instructions.md`: le tue istruzioni persistenti; `editorial/maintenance.yml`: ciò che resta da aggiornare dopo una proposta che hai usato;
- `editorial/runs/`: i giri editoriali; `editorial/merges/`, `editorial/regenerations/` ed `editorial/comparisons/`: le unioni, le rigenerazioni e i confronti dei lettori;
- `history/`: ciò che una proposta che hai usato ha sostituito (`history/prose/`, `history/scripts/`, `history/drafts/`);
- `provocateurs/`, `guardians/` e `researchers/`: i profili della squadra editoriale che il libro ha cambiato o aggiunto;
- `research/`: l'archivio delle ricerche.
