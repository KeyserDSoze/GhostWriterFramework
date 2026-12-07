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

Quando un libro è aperto, il menu raggruppa le sue pagine: **Libro** (Panoramica, Dashboard, Memoria del libro, la Saga quando il libro ne ha una, **Impostazioni libro**), **Progettazione** (Sinossi, Bibbia, Studio, Rete narrativa, Registro delle decisioni), **Scripting** e **Scrittura** (una pagina ciascuno), **Autopilot** (In diretta, Configurazione), **Squadra** (una pagina da cui si aprono Direttore, Brainstormer, Ghostwriter, Ricercatori, Provocatori, Guardiani, Auditor, Stile di valutazione e Lettori simulati), **Verifica e pubblicazione** (Reader, Audit, Esporta) e **Materiali** (Ricerche, Annotazioni, Asset). Il canone viene dopo. Il titolo di un gruppo lo apre e lo chiude: **Verifica e pubblicazione** e **Materiali** partono chiusi, questo dispositivo ricorda ciò che hai aperto o chiuso, e il gruppo della pagina in cui sei è sempre aperto. In cima al menu, **Richiede te** elenca ciò che aspetta te (le bozze da scegliere, le voci da approvare, ciò che chiede l'autopilot) e sparisce quando non aspetta nulla, e **Vai a…** (Ctrl/Cmd+K, o il pulsante di ricerca nella barra in alto) trova una pagina, un capitolo per numero o titolo, una scena, una voce del canone o una ricerca.
