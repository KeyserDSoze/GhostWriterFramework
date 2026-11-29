# Fuori dal coro

I Fuori dal coro sono una stanza degli scrittori accanto al direttore, ai ghostwriter e ai lettori simulati. I lettori giudicano e danno un voto; i Fuori dal coro **propongono e controllano**: danno idee e rilievi, mai un voto, e nulla di ciò che dicono viene applicato da sé. Sei tu a decidere che cosa tenere.

## Provocatori e sentinelle

Quattordici Fuori dal coro arrivano con Narrarium, in italiano e in inglese, in due gruppi.

- I **provocatori** danno idee: il Sovversivo (capovolge le premesse), l'Avvocato del diavolo (l'obiezione più forte a ogni scelta, e il pre-mortem: perché il libro fallirà), il Cacciatore di cliché, l'Ingegnere dei colpi di scena, l'Ospite di genere (che cosa farebbe qui un autore noir, horror o comico), l'Ingenuo (l'ovvio «perché?»), l'Antagonista (un'agenda per il cattivo e i personaggi secondari), il Seminatore di caos (vincoli come «senza dialoghi») e il Poeta.
- Le **sentinelle** controllano ciò che c'è: il Contabile delle promesse (ogni promessa ha la sua ricompensa), il Custode della continuità, il Guardiano dei segreti, l'Esperto di dominio (il dominio lo scegli tu: un ingegnere robotico, un avvocato, uno storico) e lo Stress-test morale.

Ognuno ha un mandato, un temperamento, un'**audacia** da 1 (prudente) a 10 (temerario), un **rispetto del canone** (fedele, flessibile o sovversivo) e dice che cosa dà (idee, obiezioni, domande, vincoli o rilievi). Tre preset scelgono chi viene interpellato: **Stanza creativa**, **Pre-mortem** e **Controllo qualità narrativa**.

## La pagina Fuori dal coro

Apri **Fuori dal coro** nel gruppo **Profili** del menu del libro. L'elenco mostra ogni Fuori dal coro con il suo gruppo, da dove viene (predefinito, il tuo account, questo libro) e un interruttore per accenderlo o spegnerlo; **Mostra** filtra provocatori, sentinelle o i tuoi. Scegline uno per vederlo e cambiarne tutto: nome, gruppo, mandato, temperamento, audacia, rispetto del canone, che cosa dà, dominio e prompt.

**Dove vanno le tue modifiche** decide dove si salva una modifica:

- **Questo libro** scrive il Fuori dal coro nel libro (`wildcards/<slug>.md`): lo usate tu e l'autopilota in questo libro. Un predefinito che cambi ha un file suo; **Ripristina predefinito** lo toglie.
- **Tutti i miei libri** tiene il Fuori dal coro nel tuo account, sincronizzato come le tue impostazioni, e lo usi in ogni libro quando consulti tu la stanza. L'autopilota usa la stanza del libro, anche sul tuo server personale: **Copia in questo libro** gli dà un tuo Fuori dal coro.

**Nuovo Fuori dal coro** ne avvia uno tuo, **Duplica** copia quello che stai guardando, **Esporta** ne scarica il file (`<slug>.wildcard.md`) e **Importa** aggiunge file (uno o più) dove vanno le tue modifiche. Un file che non si legge per intero non viene mai interpellato, e la pagina dice che cosa non va.

## Segreti

Solo una sentinella può conoscere i segreti come te (il Guardiano dei segreti li conosce, per scovare uno spoiler involontario). Ogni altro Fuori dal coro conosce solo i segreti che il testo ha già raggiunto, mai uno ancora nascosto lì.

## Idee fuori dal coro su una selezione, una scena o un capitolo

Fai clic destro su una selezione in una scena, su una scena o su un capitolo e scegli **Idee fuori dal coro…**. Scegli chi interpellare (**Stanza creativa**, **Pre-mortem**, **Controllo qualità narrativa**, o le voci una per una) e, se vuoi, che cosa chiedere; il dialogo dice quanto costerà la consultazione prima che parta. Le idee arrivano in una tabella: chi l'ha data, perché funziona, che cosa cambia e il rischio. **Accetta** o **Scarta** ognuna (o tutte insieme), poi premi l'unico pulsante:

- le decisioni restano nel diario della stanza (`bible/ideas.yml`), così la stanza non ripropone ciò che hai scartato;
- per una selezione o una scena, il ghostwriter la riscrive usando le idee accettate come materiale, e vedi la differenza prima di tenerla;
- per un capitolo, le idee accettate si aggiungono alla sua voce nella Sinossi, che l'autopilota segue (per un capitolo già scritto chiede, o fa, ciò che hai scelto per una voce cambiata).

Nulla viene applicato prima che tu prema il pulsante, e nulla del tutto se non tieni né la riscrittura né la voce.

## Chiedi alla stanza in Brainstorming

In Brainstorming (la pagina Sinossi) chiedi alla stanza che cosa pensa: scegli **Chiedi alla stanza** tra i suggerimenti, o chiedilo con parole tue («che cosa cambierebbero i provocatori?», «fai un pre-mortem», «che cosa dicono le sentinelle del capitolo 4?»). Da due a quattro voci leggono tutta la Sinossi, un capitolo con i capitoli accanto, o un'idea di cui state parlando, e rispondono nella chat, ognuna come un personaggio a sé, con idee e mai un voto; poi Brainstorming le soppesa: su che cosa concordano, l'idea più forte, i rischi. Brainstorming può anche chiedere alla stanza di sua iniziativa quando un secondo parere aiuterebbe davvero (sei bloccato, vuoi delle alternative, o sta per proporre un grande cambiamento), al massimo una volta per risposta. Sotto le voci la chat dice quanto è costata la consultazione: è contata nella pagina dei Costi come *Idee dei Fuori dal coro*, e il tetto di spesa di una consultazione che dai alla stanza nella configurazione dell'autopilot (la scheda *Revisione*, *Fuori dal coro*) vale anche qui. Se un'idea ti piace, chiedi a Brainstorming di trasformarla in una proposta della Sinossi, che rivedi e applichi come sempre. Il Guardiano dei segreti non siede nella stanza di Brainstorming: Brainstorming non vede mai i segreti.

## Chiedi al Copilot

In un capitolo o in una scena, chiedi al Copilot «che cosa pensano i provocatori di questo capitolo?» (o le sentinelle, un pre-mortem, il Poeta e l'Antagonista per nome). Le voci rispondono nella chat, ognuna come un personaggio a sé, e si apre la tabella delle loro idee, dove le accetti o le scarti e le applichi come da un clic destro.

## Con il Copilot sulla pagina Fuori dal coro

Sulla pagina il Copilot vede ogni Fuori dal coro e propone le modifiche come un unico insieme: «crea un provocatore che pensa come un hacker», «spegni il Seminatore di caos», «fai dell'Esperto di dominio un avvocato marittimista». Vedi ogni Fuori dal coro con il suo stato prima che venga scritto qualcosa, applichi tutto in una volta e puoi annullare. Il Copilot cambia la stanza del libro: un predefinito lì si spegne, non si cancella mai.

## Nell'autopilot

L'autopilot consulta la stanza solo se lo attivi, e il direttore vaglia ciò che dà: accolta, adattata o scartata, sempre con il motivo, nel registro della stanza. Proseguono solo le idee che accoglie, mai come un voto.

- **Prima della valutazione di un progetto.** In **Progetta il libro**, spunta **I Fuori dal coro leggono prima il progetto** (oppure, in **Configurazione** → **Revisione**, **Fuori dal coro** → **Prima della valutazione di un progetto**). Prima della prima valutazione del direttore un pre-mortem (l'Avvocato del diavolo, l'Ingenuo, l'Antagonista, il Contabile delle promesse) dice perché il libro fallirebbe così come è progettato e che cosa lo renderebbe migliore, e il direttore porta nella sua valutazione ciò che accoglie. Quando quella valutazione chiede modifiche, anche la riscrittura dei capitoli del Brainstormer legge le idee accolte, come materiale per le modifiche. Una volta in ogni progettazione.
- **Prima dei pitch.** Quando una progettazione propone pitch alternativi, spunta **I Fuori dal coro aprono l'idea prima dei pitch** in **Progetta il libro** (oppure **Prima dei pitch** nella scheda Revisione). La stanza creativa suggerisce direzioni, ribaltamenti e generi che la tua idea potrebbe prendere, e i pitch del Brainstormer leggono le idee che il direttore accoglie. Una volta in ogni progettazione.
- **Quando le revisioni di un progetto si bloccano.** Spunta **I Fuori dal coro affrontano lo stallo delle revisioni** (oppure **Quando le revisioni di un progetto si bloccano**). Quando due revisioni di fila non alzano il voto, invece di concludere lì la progettazione la stanza creativa legge il progetto; le idee che il direttore accoglie diventano un giro in più, che il Brainstormer riscrive nei capitoli che indicano. Se non ne accoglie nessuna, la progettazione si conclude come avrebbe fatto. Al massimo tante volte in una progettazione quante ne permetti (da 1 a 3), e mai oltre le revisioni che permetti.
- **Prima di una revisione che chiedi tu.** Sotto **Rivedi il progetto** nello Studio, spunta **I Fuori dal coro leggono prima il progetto** (oppure **Prima di una revisione del progetto che chiedi tu**): un pre-mortem del progetto, o del capitolo che chiedi, prima della sua revisione; la revisione dei capitoli dice che cosa cambierebbero le idee accolte, e quando la revisione riscrive i capitoli sotto il suo obiettivo li riscrive anche con quelle idee.
- **Prima di Rivedi e completa.** In **Progetta il libro** con **Rivedi e completa la tua Sinossi**, spunta **I Fuori dal coro leggono prima i tuoi capitoli** (oppure **Prima di «Rivedi e completa»**): la stanza creativa legge i capitoli che hai scritto, e ciò che viene proposto per loro usa le idee che il direttore accoglie, mai contro ciò che hai scritto.
- **Quando una revisione del libro si blocca.** In **Configurazione** → **Revisione**, **Quando una revisione del libro si blocca**. Funziona con un giro per il libro intero (**Correggi il libro** o **Mostrami prima le correzioni**): quando due giri di fila non alzano nulla, invece di un altro giro identico la stanza creativa legge l'intero libro, e le idee che il direttore accoglie alimentano le sue correzioni del libro. Al massimo tante volte in una revisione quante ne permetti (da 1 a 3).
- **Voci, consultazioni e spesa.** La stessa parte ha le voci di una consultazione (da 1 a 8, 4 se vuota), le consultazioni a un blocco e il tetto di spesa di una consultazione, e dice quanto costa una consultazione; lo dice anche ogni interruttore dello Studio. Nella pagina Costi queste chiamate sono dell'autopilot. Su un server personale serve la versione 0.1.27 o successiva, e la 0.1.35 o successiva prima dei pitch, allo stallo di un progetto, prima di una revisione che chiedi tu e prima di Rivedi e completa: a uno più vecchio non vengono offerti, e lo dice. L'autopilot usa la stanza del libro: copia nel libro un Fuori dal coro del tuo account per averlo lì.
