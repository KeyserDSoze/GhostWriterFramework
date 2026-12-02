# Libri, capitoli e paragrafi

Il file root **book.md** contiene metadati e descrizione del libro. I capitoli vivono in **chapters/<numero-slug>/** e ogni paragrafo definitivo è un file Markdown numerato.

## Capitolo

Un capitolo contiene metadati, paragrafi definitivi ordinati, eventuale override dello stile, resume e valutazione.

## Paragrafo

Un paragrafo o scena contiene frontmatter e body di prosa definitivo. La pagina paragrafo si apre in modalità reader; passa a Modifica per cambiare metadati e prosa. Tornando al reader scegli se salvare o scartare le modifiche.

## File collegati

I paragrafi possono avere script, bozze, valutazioni, valutazioni lettore e asset immagine. Riordino e cancellazione aggiornano i percorsi gestiti.

Le bozze stanno in `drafts/<capitolo>/`. Un libro che ne tiene ancora qualcuna in un posto più vecchio dentro le cartelle dei capitoli (`chapters/<capitolo>/drafts/`, o `chapters/<capitolo>/draft.md`) lo dice sopra i suoi capitoli, con quante sono e dove va ciascuna: **Spostale** le sposta tutte in un solo commit, conservandone i nomi (un nome già preso riceve `-from-chapter-folder` accanto alla bozza che c'è, che non viene mai sovrascritta).
