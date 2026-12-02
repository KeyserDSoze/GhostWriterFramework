# Server MCP di un libro

Ogni libro sul tuo server personale può avere il suo **Server MCP**: un indirizzo del server (`/mcp/<nome>`) dove un assistente come Claude Code, Cursor, VS Code, ChatGPT o Claude.ai legge il libro e lo modifica con strumenti simili a quelli del Copilot di Narrarium (il [Model Context Protocol](https://modelcontextprotocol.io)). È spento per ogni libro finché non lo accendi, un libro alla volta. La [pagina MCP](/mcp) pubblica elenca ogni strumento che l'assistente riceve, con ciò che consente ogni permesso.

## Dove si trova

Apri il libro e vai in **Impostazioni libro**: la sezione **Server MCP** è in fondo alla pagina. Ciò che cambi lì vale subito sul server, senza **Salva**. La sezione è per un libro che sta sul tuo server personale (spostalo lì da **Dove gira**, nella pagina **In diretta** del suo autopilot); per ogni altro libro ha una riga con la strada per **Impostazioni** → **Server personale**.

## Accenderlo

Attiva **Server MCP di questo libro**. La sezione mostra allora l'**Indirizzo** del libro, con un pulsante che lo copia, e il suo **Nome dell'indirizzo**, l'ultima parte dell'indirizzo: lettere minuscole, cifre e trattini singoli, fino a 80 caratteri. **Cambia l'indirizzo** gli dà un altro nome; se il server ne rifiuta uno (ce l'ha un altro libro, o non è un nome valido), il campo dice perché.

Spegnerlo, o cambiare l'indirizzo, **scollega ogni app** collegata al libro: ognuna dovrà chiederti di nuovo il permesso, e ogni assistente avrà bisogno del nuovo indirizzo. La pagina chiede conferma prima di fare l'una o l'altra cosa, e dice quante app sono collegate.

Se il server non ha ancora un indirizzo pubblico, l'indirizzo funziona solo sul computer del server, e la sezione lo dice con le parole del server: ChatGPT, Claude.ai e gli assistenti su altri dispositivi hanno bisogno di un indirizzo pubblico **https**, che imposti nel pannello di amministrazione del server (**Rete approvata**).

## Che cosa può fare un assistente con il libro

Che cosa può fare un assistente dipende dai permessi che gli dai: leggere il libro, modificare il libro e controllare l'autopilot (gli strumenti che mettono al lavoro l'IA, e spendono i crediti del server, hanno bisogno di quest'ultimo). Oltre ai capitoli, alle scene, al canone e alla Sinossi (più sotto), i suoi strumenti seguono gli ambienti del libro, come fa l'app:

- **Progettazione, Scripting e Scrittura**: `consolidation_status` e `read_instructions` leggono a che punto è ogni unità e le tue istruzioni persistenti; `consolidate_units`, `reopen_units` ed `edit_instructions` le cambiano come fanno i riquadri dell'app (un'istruzione che incontra una decisione bloccata si salva solo dopo che la confermi).
- **Le bozze della Sinossi**: `synopsis_drafts` le elenca, `synopsis_request` rifà una voce da un prompt, come **Rigenera con un prompt…**, e `synopsis_choose` riferisce la tua scelta.
- **Scripting**: `scripting_chapter` e `scripting_proposal` leggono gli Script di un capitolo e una proposta accanto a loro; `scripting_generate` chiede al Ghostwriter gli Script delle scene, come proposta; `scripting_choose` riferisce la tua scelta.
- **Scrittura**: `writing_units` e `writing_proposal` leggono le bozze, il testo consolidato e le proposte; `writing_request` chiede al Ghostwriter una proposta da una bozza, da uno Script o dal testo attuale; `writing_choose` riferisce la tua scelta, e `writing_refresh` aggiorna i riassunti e i resume che l'uso di una proposta ha lasciato da fare.
- **Confrontare e unire**: `version_merge`, `version_regenerate` e `version_ask_readers` fanno ciò che fanno nell'app **Unisci con un prompt**, **Rigenera con un prompt** e **Chiedi il parere ai Lettori**; `version_operations` le elenca, `version_continue` riprende una che si è fermata a metà, e `version_brainstorm_choose` adotta o mette da parte un'alternativa di un giro di Brainstorming.
- **La squadra e le ricerche**: `list_team` elenca i Provocatori e i Guardiani, e `migrate_team` sposta tra loro i profili dei vecchi «Fuori dal coro»; `research_list` e `research_read` leggono l'archivio delle ricerche, e `research_run` fa una ricerca con uno dei Ricercatori (sul server, Brave Search compreso); `editorial_start` avvia un giro editoriale, compresi i preset dello Scripting.

Uno strumento che riferisce una tua scelta si usa solo quando l'hai fatta, e fa i controlli dell'app: una proposta cambiata dopo che è stata letta, un capitolo congelato, una decisione bloccata o la tua bozza di lavoro lo fermano, e non si scrive niente. La [pagina MCP](/mcp) pubblica elenca ogni strumento con i suoi parametri.

## Claude Code, Cursor e VS Code

Questi assistenti mandano un **token** in un'intestazione. Creane uno per l'assistente nel pannello di amministrazione del server (**Client**), con i soli permessi che gli servono, e mettilo al posto di `IL_TUO_TOKEN` nella configurazione che la sezione mostra per ciascuno, per esempio:

```bash
claude mcp add --transport http il-porto-di-vetro https://books.example.net/mcp/il-porto-di-vetro \
  --header "Authorization: Bearer IL_TUO_TOKEN"
```

Il token va nell'intestazione `Authorization`, mai nell'indirizzo. Narrarium non mostra mai il token di questo dispositivo.

## ChatGPT e Claude.ai

Su un server che lascia collegare le app da sole (con OAuth), incolla l'indirizzo: in Claude.ai come connettore personalizzato, in ChatGPT come connettore in modalità sviluppatore, con OAuth. Si apre una pagina del **tuo** server: dimostri che sei tu con una **passkey** (o il codice amministratore) e scegli cosa può fare l'app. Di base può solo leggere; modificare il libro e comandare l'autopilot restano spenti finché non li accendi.

**App collegate** elenca le app collegate al libro: il nome che l'app si è data, cosa può fare (leggere il libro, modificare il libro, comandare l'autopilot), l'indirizzo a cui torna, quando è stata collegata e quando è stata usata l'ultima volta. **Revoca** ne scollega una, dopo aver chiesto conferma; **Aggiorna l'elenco** lo rilegge, per un'app che hai appena autorizzato. Le tue passkey e il registro delle ultime chiamate sono nel pannello di amministrazione del server, in **App collegate (MCP)**.

## La Sinossi

Un assistente che può leggere il libro può leggerne la **Sinossi** (il tuo piano capitolo per capitolo, che l'autopilot segue) con due strumenti: `read_outline`, che dà la descrizione del libro e le voci una pagina alla volta (può anche cercare un numero o delle parole), e `read_outline_entry`, che dà una voce intera, con l'indicazione se il suo capitolo è già scritto o congelato e cosa farebbe l'autopilot se la voce cambiasse. Un assistente che può modificare il libro cambia la Sinossi con `edit_outline`: fino a 50 modifiche di fila (aggiungere, inserire, spostare, togliere o cambiare una voce, cambiare la descrizione del libro), salvate insieme in **un solo commit** che puoi annullare. La Sinossi si cambia solo così, come fa lo strumento «Modifica la Sinossi» del Copilot: l'assistente non può scriverne i file come file qualsiasi. Ciò che scrive lì è **tuo** (l'autopilot lo segue e non lo riscrive mai). Può sostituire il testo di una voce solo dopo averla letta, e se nel frattempo l'hai cambiata non scrive nulla. Una modifica che toccherebbe più di 1.000 file (per esempio un nuovo capitolo in testa a una Sinossi lunghissima) resta a te, nella pagina Sinossi.

## Il rischio

Un modello che legge il libro legge testo, e il testo può dire qualsiasi cosa: può essere convinto a usare gli strumenti (si chiama prompt injection). Quindi dai il permesso di modifica solo alle app di cui ti fidi, dai a ogni assistente solo i permessi che gli servono, e spegni il server MCP di un libro su cui non lavori con un assistente. Ogni modifica di un assistente è un commit del libro, che puoi annullare.
