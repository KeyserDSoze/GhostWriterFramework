# Come funziona Narrarium

Narrarium è un'applicazione browser per scrivere libri in cui il repository è la fonte di verità.

## Dove vivono i dati

- **Repository GitHub:** metadati libro, canone, capitoli, paragrafi, bozze, script, valutazioni, ricerche, asset, ghostwriter, lettori simulati e relative valutazioni, e i file editoriali: le proposte che aspettano la tua scelta, i registri dei consolidamenti, le tue istruzioni persistenti, i profili dei Provocatori, dei Guardiani e dei Ricercatori.
- **Repository locale del browser:** working copy local-first usata per modifica rapida, commit, pull e push.
- **Google Drive o OneDrive:** impostazioni private, credenziali AI, libri collegati, chat Copilot, clipboard e registro costi.
- **Provider AI:** le richieste partono direttamente dal browser usando le integrazioni configurate dall'utente.

## Capability principali

- gestione strutturata del libro e del canone;
- tre ambienti: Progettazione (la Sinossi), Scripting (lo Script di ogni scena) e Scrittura (la bozza, il testo consolidato e le proposte);
- scrittura di capitoli e paragrafi, a mano o con il Ghostwriter;
- un solo confronto per ogni livello: mantieni, usa, chiedi al Direttore o ai lettori, rigenera o unisci con un prompt;
- contratti di prosa dei ghostwriter e stile valutativo;
- Copilot e Fantasmino con Tool Registry configurabile;
- Router AI con task, nuovi tentativi e fallback;
- Ricercatori, Deep Research e promozione nel canone;
- valutazioni editoriali e con lettori simulati;
- reader preview ed export DOCX, PDF ed EPUB;
- working copy Git locale con commit, pull, push, branch e PR.

## I tre ambienti

Un libro si progetta in **Progettazione**, si dirige scena per scena nello **Scripting** e si scrive nella **Scrittura**. Ogni ambiente ha le sue pagine, i suoi stati (da fare, in lavorazione, in review, in attesa di decisione, consolidato, riaperto) e il suo risultato approvato, e il selettore in cima alle sue pagine ti porta allo stesso capitolo negli altri. Niente richiede l'autopilot: vedi la guida *I tre ambienti*.

## Il menu di un libro

Quando un libro è aperto, il menu raggruppa le sue pagine: **Libro** (Panoramica, Dashboard, e la Saga quando il libro ne ha una), **Progettazione** (Sinossi, Bibbia, Studio, Giri preimpostati, Rete narrativa), **Scripting** (Script per capitolo), **Scrittura** (Manoscritto), **Memoria** (Memoria del libro, Registro delle decisioni), **Autopilot** (In diretta, Configurazione), **Profili** (Direttore, Brainstormer, Ghostwriter, Provocatori, Guardiani, Ricercatori), **Valutazione** (Auditor, Stile di valutazione, Lettori simulati) e **Strumenti** (Reader, Annotazioni, Esporta, Audit, Ricerche, Asset). **Impostazioni libro** sta in fondo al menu del libro, a parte, e il canone viene subito dopo. Il titolo di un gruppo lo apre e lo chiude: questo dispositivo ricorda i gruppi che hai chiuso, e il gruppo della pagina in cui sei è sempre aperto.
