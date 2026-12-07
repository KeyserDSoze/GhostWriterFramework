# Provocateurs and Guardians

The editorial team of a book has its Brainstormer, its Ghostwriter, its simulated readers, its auditors, its Researchers and its Director, and two families that challenge and defend the work. The **Provocateurs** challenge it: divergent ideas, objections, radical alternatives, questions and constraints (the Devil's Advocate is one of them). The **Guardians** defend what works: your intentions and the best choices of the book; they contest the changes that make it worse and propose improvements that fit. Neither gives a score, and nothing they say is applied by itself: you decide what to keep.

The Guardians are not auditors: an auditor checks criteria with evidence and finds defects (the Custodians of the plot, the secrets or the voices are auditors, see the guide *Editorial work*), while a Guardian takes part in the creative work, argues and proposes.

## Who they are

Narrarium comes with nine Provocateurs and seven Guardians, in English and in Italian:

- **Provocateurs**: the Subversive (turns the premises upside down), the Devil's Advocate (the strongest objection to each choice, and the pre-mortem: why the book will fail), the Cliché Hunter, the Twist Engineer, the Genre Guest (what a noir, horror or comic author would do here), the Naive (the obvious «why?»), the Antagonist (an agenda for the villain and the secondary characters), the Chaos Maker (constraints such as «without dialogue») and the Poet.
- **Guardians**: the Author's Advocate (what you wanted the work to be), the Plot Weaver (the connections across the plot), the Ledger Keeper (every promise gets its payoff), the Continuity Guardian, the Secrets Guardian, the Domain Expert (you choose the domain: a robotics engineer, a lawyer, a historian) and the Moral Stress-Test.

Each one has a mandate, a temperament, an **audacity** from 1 (prudent) to 10 (reckless), a respect for the canon (faithful, flexible or subversive) and says what it gives (ideas, objections, questions, constraints, a defence and improvements, connections across the plot). Three rooms choose who is asked: **Creative room**, **Pre-mortem** and **Defence of what works**.

## Their pages

**Provocateurs** and **Guardians** are pages of the **Team** of the book (menu **Team**). The list shows every voice with where it comes from (**Built-in**, **My account**, **This book**) and a switch to turn it on or off; **Show** filters **All**, **On** or **Mine**. Choose one to see and change everything about it: **Name**, **Mandate**, **Temperament**, the audacity, **Respect for the canon**, **What it gives**, **Domain**, **What it knows of the secrets**, **Where it takes part** and **Prompt of the persona**.

- **Where it takes part** limits a voice to some workflows (Design, Scripting, Writing, Review); with none ticked it takes part everywhere. A run of another workflow lists it as not pertinent, with the reason.
- **AI route**: each family is a task of **AI Router** (**Provocateurs** and **Guardians**), and **Open the AI Router** leads there.
- **Where your changes go**: **This book** writes the voice into the book (`provocateurs/<slug>.md` or `guardians/<slug>.md`): you, the editorial runs and the autopilot use it in this book, and **Restore default** takes away your change to a built-in one. **All my books** keeps it with your account, synchronised like your settings, and every book uses it unless the book changes it.
- **New Provocateur** or **New Guardian** starts one of your own, **Duplicate** copies the one you look at, **Export** downloads its file and **Import** adds files where your changes go; **Copy to this book** and **Copy to all my books** move a voice between the two places. A file that cannot be read whole is never asked, and the page says what is wrong with it.

On these pages the Copilot sees the voices of the family and proposes changes as one batch («create a Provocateur who thinks like a hacker», «turn off the Chaos Maker», «make the Domain Expert a maritime lawyer»): you see every voice with its state before anything is written, apply the batch at once, and can undo it. A built-in voice is turned off, never deleted.

## Secrets

Only a Guardian may know the secrets as you do (the Plot Weaver and the Secrets Guardian do, to keep the plot together and to catch an involuntary spoiler). Every Provocateur knows only what the text may know: never a secret still hidden there.

## Ask the team about a passage, a scene or a chapter

Right-click a selection in a scene and choose **Ask the team about the selection…**, or a scene or a chapter and choose **Ask the team…**. **Ask the Provocateurs and the Guardians** asks **Who is asked** (a room, or **Choose the voices**, up to eight: three or four give the best room) and, if you like, **What you ask (optional)**, and says what the consultation will cost before it starts; **Ask** starts it.

The answers arrive in **Ideas of the Provocateurs and the Guardians**: who gave each one, what it is (an idea, an objection, what it defends, a connection), why it works, what it changes and its risk. **Accept** or **Skip** each one (or **Accept all**, **Skip all**), then press the one button: **Apply to the selection**, **Apply to the scene** or **Apply to the Synopsis entry**.

- The decisions are kept in the journal of the ideas (`bible/ideas.yml`), so the team does not propose again what you skipped.
- For a selection or a scene, the Ghostwriter rewrites it with the accepted ideas as material, and you see the difference before keeping it.
- For a chapter, the accepted ideas are added to its entry in the Synopsis, which the autopilot follows.

Nothing is applied before you press the button, and nothing at all if you keep neither the rewrite nor the entry.

## In Brainstorming and with the Copilot

In Brainstorming (the Synopsis page) choose **Ask the room** among the ideas to begin with, or ask in your words («what would the Provocateurs change?», «run a pre-mortem», «what do the Guardians say of chapter 4?»). Two to four voices answer in the chat, each as its own character, and Brainstorming weighs them; it may also ask the room on its own, at most once in an answer, when a second opinion really helps. Brainstorming never sees the secrets, so the voices that know them do not sit in its room.

Anywhere in a chapter or a scene, ask the Copilot «what do the Provocateurs think of this chapter?» or «what must stay of this scene?»: its tools **Ask the Provocateurs** and **Ask the Guardians** ask the voices you name, or a room, and the table of their ideas opens as from a right click.

What you ask the team yourself is counted on the Costs page under *Provocateurs and Guardians*; what the autopilot asks counts as the autopilot's.

## In the editorial runs and in the autopilot

In the launcher of an editorial run, **Who takes part** lists every Provocateur and every Guardian of the book: the ones you tick are each a call of their own in every round, and one that cannot take part says why (off, a file with problems, not for this workflow). **The Guardians answer the Provocateurs** makes the Guardians speak after the Provocateurs, with their proposals and the previous version in front of them: they defend, contest and improve. The Director triages what they give (accepted, adapted, rejected or deferred, always with the reason), and the editorial memory keeps it.

In the autopilot, **Configuration** → **Review** → **Provocateurs and Guardians**: **When a review of the book stalls** has the creative room read the whole book instead of another identical round, and the ideas the director accepts feed its corrections of the book; the same part sets the voices of a consultation, how many consultations a review may make and the money cap of one (see *When a book stays under the target* in the guide *Autopilot, director and personal server*).

## Profiles of the old «Fuori dal coro»

The two families were once one container, «Fuori dal coro» (*Wildcards*: provocateurs and sentinels, in the folder `wildcards/`). When a book or your account still has profiles there, both pages say so in **Profiles to move**, and **Move them** moves them to the Provocateurs and the Guardians: each keeps its changes, its prompt and its old id (`legacy_id`), and the settings of the old container (its route, its model tags, its switches for the Copilot) are copied to both families. Nothing is lost, and moving again changes nothing; the page lists the old files that are no longer used. Until a family has a route of its own in **AI Router**, it follows the route of the old container, **Team (old)**.

## When something goes wrong

- *No voice gave an idea*: try other voices, or ask again later; a voice that failed says why in the table.
- *The voices could not be asked*: the message says why (often no model for the route of the family: see **AI Router**).
- *The text changed while the voices were answering: the rewrite was not put in*: ask again on the text as it is now.
- A voice that never takes part: check its switch, **Where it takes part** and the problems of its file on its page.
