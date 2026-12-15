# Sagas

A **saga** groups books that share characters, places, secrets and decisions. The shared canon lives in the saga, and each volume stays a book of its own.

A saga lives in the same repository as its volumes, which is a *project* (see [Repository Spec](repository-spec.md#layout-2-projects)): `sagas/saga_001/` holds the saga and the canon its volumes share, and each volume is a book folder, `books/book_001/`, `books/book_002/`, …. They share one working copy and one sync. The saga logic lives once in [`narrarium-engine`](../packages/engine/README.md) (`src/saga/`); the web app only provides the storage and the catalog.

Older sagas were one repository for the saga and one more for each volume, linked by `book:<uid>`. That model is still read, but nothing creates it any more: a new saga is always a folder of a project, and its volumes are books of the same project.

## The files

### The saga's folder

When the app creates a saga it writes, in the project (`project.md` lists it under `sagas`):

- `sagas/saga_001/book.md` with `kind: saga`;
- `sagas/saga_001/saga.md`, the manifest;
- `sagas/saga_001/bible/decisions.md`.

The saga's shared canon goes in the same folders as a book's, inside the saga's folder: `characters/`, `locations/`, `factions/`, `items/`, `secrets/` and `timelines/events/`. The saga may also have its own Constitution in `bible/vision.md` (see [Story Bible](story-bible.md#the-constitution-biblevisionmd)). In the library, the saga is an entry with `kind: "saga"`, and the entries of one project share its working copy.

### `saga.md`

The frontmatter names the saga and lists its volumes; the body is the description of the saga.

```yaml
---
type: saga
id: saga:sg-4k2m9q7x1a0b
uid: sg-4k2m9q7x1a0b
schema_version: 1
title: The Glass Chronicles
language: en
books:
  - ref: book:bk-1a2b3c4d5e6f
    title: The Glass Harbor
    reading_order: 1
    publication_order: 1
    chronology: { label: Year 12, position: 2, relation: main }
    status: published
    role: The opening
    added_at: 2026-11-30T10:00:00.000Z
  - ref: book:bk-7g8h9i0j1k2l
    title: Before the Glass
    reading_order: 2
    chronology: { label: Year 1, position: 1, relation: prequel }
    status: writing
    added_at: 2026-12-01T10:00:00.000Z
removed:
  - { ref: book:bk-…, title: …, removed_at: …, reason: … }
---

What ties the volumes together.
```

A volume has three orders, which are never the same thing:

- `reading_order`: the order in which a reader is meant to meet the volumes. It runs 1..n, unique, with no gaps.
- `publication_order`: the order in which the volumes came out. It is unique when present and empty while a volume is not out.
- `chronology`: where the volume's story stands in the saga's own time. It has a `position` (any number: 1.5 sits between 1 and 2), a `label` («Year 12») and a `relation`: `main`, `prequel`, `sequel`, `interquel`, `parallel` or `standalone`. A prequel can be read second and happen first.

The other keys of a volume are:

- `status`: `planned`, `writing`, `written` or `published`;
- `role`: what the volume is in the saga;
- `added_at`.

`removed` keeps the history of the volumes taken out of the saga. A saga lists at most 200 volumes and keeps at most 500 removed ones.

The manifest is read softly. What cannot be read is reported (in English) and left out, keys the engine does not know are kept and written back, and a file that cannot be read whole is never rewritten.

### The book's side: `book.md`

A volume says it belongs to the saga in its own `book.md`:

```yaml
uid: bk-1a2b3c4d5e6f      # the book's identity: the saga lists it as book:<uid>
saga: saga:sg-4k2m9q7x1a0b
```

- A book belongs to one saga at a time.
- In a project the two sides (`saga.md` of the saga's folder, `book.md` of the book's folder) are written by **one** commit, so they cannot disagree: adding, removing and reordering volumes are each one change set (`projectAddVolume`, `projectRemoveVolume`, `projectReorderVolumes`). In an older saga of linked repositories the two sides are two commits, and `sagaMembershipProblems` says where they disagree; the saga page lists the disagreements under «What does not match» and offers **Repair**.
- Removing a volume deletes nothing. The book keeps its folder and every file, the saga stops listing it (and keeps a record in `removed`), and the book's `book.md` stops naming the saga.

## Shared canon and inheritance

What a volume inherits from its saga is resolved over the files of the saga's folder and of the book's folder (`resolveSagaScope`; in a project, `resolveProjectSagaScope` reads both through rooted views of the one repository). Every item says where it comes from: the saga or the book (`saga:<uid>` or `book:<uid>`) and the path in its folder.

- **Shared canon.** The canon of the saga is the volume's canon too, without a copy: a fact of the saga has one canonical file, in the saga.
- **Specialization.** A file of the book with the kind and the slug of a saga entity is a specialization only when it says so: `extends: saga:<uid>/<kind>:<slug>`. A specialization holds what is particular to this volume, such as a snapshot of the character at its time. A file under another name may extend a saga entity too.
- **Duplicate.** Without `extends`, a book file with the kind and slug of a saga entity is a duplicate (`duplicate_entity`) that the author settles. Neither file ever replaces the other in silence: both are listed.
- **Researchers.** The saga's `researchers/<slug>.md` change the researchers of every volume, between the author's account and the book (built-in → account → saga → book → run): the Researchers page of a volume edits them in the layer **The saga «…»**. See [Researchers](researchers.md#the-family).

### Decisions and conflicts

The locked decisions of the saga and those of the book both bind. Three cases need attention:

| Code | When |
|---|---|
| `lock_conflict` | A locked decision of the book contradicts a locked decision of the saga, because: <br>• they are about the same chapter, file or secret (`scope`); <br>• one has a phrase the other forbids (`avoid`); <br>• the book's decision says `overrides: <the saga's decision>` (`overrides`); <br>• a locked decision of the book is declared an exception of the saga's (`locked_exception`: an exception must stay open). <br>Only the author settles it. |
| `decision_divergence` | An open decision on one side goes against the other side (a forbidden phrase, an override). |
| `duplicate_entity` | The book has its own file for a saga entity without `extends`. |

An open decision of the book may be a local exception: `exception_of: saga:<uid>/decision:<id>`. It holds for that book only, and the saga is never changed by it. The keys `exception_of` and `overrides` live in the decisions of `bible/decisions.md`.

## Access and spoilers

The host decides which books a viewer may open (its catalog and the caller's permissions). The saga adds two rules of its own:

- A reference into a book that the manifest does not list, or into another saga, is refused whatever the permissions say, because a reference can be made up (`filterCrossBookRefs`).
- Spoilers follow the **reading** order. A reader is told nothing of a volume later in the reading order than where they are, even when its story comes first in the saga's time. A prequel listed second keeps its secrets from whoever reads the first volume.

The viewers are:

| Viewer | Sees |
|---|---|
| `author` | Everything. |
| `agent` | What the run is allowed to open. The saga's decisions, conflicts and Constitution are included. |
| `reader` | The volumes up to their position in reading order. A canon entry of the saga is shown only when its `known_from`/`reveal_in` allow it; an entry with no threshold is the saga's common knowledge. |
| `public` | Only what is public. |

A reader or the public is never told the saga's decisions, conflicts or Constitution: they are the author's.

### What the agents are told

`sagaContextBlock` composes one deterministic prompt block, at most 8,000 characters, with:

- the saga and the volume's place in it;
- the saga's locked decisions and the conflicts only the author settles;
- the volumes;
- the saga's Constitution;
- the shared canon, with where each fact is written;
- the threads across the volumes that concern this one;
- what happened in the earlier volumes;
- the secrets the caller authorizes.

When the budget is short, the descriptive parts are shortened first, then left out in this order: the volumes, the Constitution, the earlier events, the canon, the threads, the secrets, the conflicts. The block says what it left out. The locked decisions and the conflicts between locked decisions are never cut.

In the web app the editorial runs of a volume get this block through `sagaContextProvider` (see [Editorial engine](editorial-engine.md#what-the-agents-are-told)), for a saga of the library whose working copy is on the device (a saga of a project always is: it shares the working copy of its volumes). The provider currently passes the saga, its volumes, its canon, its decisions and its Constitution; it does not pass the threads, the earlier events or the secrets yet. The personal server registers no provider, so a run there gets no saga context.

## Promises across volumes

A book on its own must pay off what it plants; a volume of a saga may leave a thread for a later volume. At the end of a volume, `classifySagaPromises` puts each open thread in one of four classes. A thread is open unless its status is `resolved` or `dropped` (`SAGA_CLOSED_THREAD_STATUSES`; `deferred` is still open), and it is paid off where it has a point with the role `payoff` (`SAGA_PAYOFF_ROLES`):

| Class | Meaning |
|---|---|
| `deferred_to_later_book` | It is expected to resolve, or it is paid off, in a later volume in reading order. It is not an error at the end of this one. |
| `must_close_here` | It is expected in this volume, or paid off in it. It is also here when it is overdue (expected or paid in an earlier volume and still open), or when it has no expectation and this is the last volume. A book without a saga is its own last volume. |
| `intentional_open` | It is left open on purpose. |
| `forgotten` | It has no payoff and no expectation, and volumes are still to come. This is a warning, not an error. |

A thread of `bible/threads.md` names its expected closing with `expected_resolution: { book, chapter }`, and a point may target another book of the saga (`book:<uid>/chapter:…`). See [Narrative network](narrative-network.md). The graph check `cross_book_unauthorized` reports references into books the caller may not open.

## In the app

- **Library.** A project with several books or a saga is one card in «My Books», with its sagas and books; a project with one book shows as that book. **New saga** (`/app/books/add?kind=saga`) creates a project with a saga: its title, language and description (`?kind=saga&project=<id>` adds a saga to an existing project). It is kept on the device like a local book and can be published to GitHub later. The project's own page (`/app/projects/:id`) lists its sagas and books and adds a book or a saga.
- **Saga page** (`/app/books/:id/saga`, also «Saga» in the Book group of the menu of a volume):
  - title and description;
  - the three orders explained;
  - «Volumes in reading order», with arrows to reorder the volumes. A volume can be edited (status, role, publication order, relation to the main story, position and name of its time) or removed from the saga;
  - **Add a volume** adds a book of the same project that is in no saga yet, as the last volume;
  - **Create a new book in this saga** creates a book in the project that joins as the last volume.
- **The Copilot.** On «All books» and on the page that adds a book or a saga it can list your sagas and plan a new one with you, then show a card (what will be created, at no cost) whose **Create the saga** runs the same creation as **New saga**. On a saga's page it proposes, as the usual reviewed batch, changes to its description, the status or role of a volume, the reading order and the Constitution. It creates no volume and adds or removes none (that is the page's **Create a new book in this saga** and **Add a volume**). See the guide «Copilot, Fantasmino and tools».
- **The Bible of a volume** has a section «From the saga». It lists each canon entry of the saga with where it lives, the book's entries that add to one (`extends`), and the conflicts only the author settles. A book without a saga shows nothing of it. The saga is opened from the library, through the project's working copy, by the uid the book names.
- **Editorial runs on a saga.** The presets `saga-overview`, `saga-design` and `saga-review`, and `brainstorm` and `version-comparison` at saga scope, work on the saga's own folder. See [Editorial engine](editorial-engine.md#presets).

## Limits

- No credential and no address is written in a saga or a book. A volume is named only by `book:<uid>`; the manifest of the project says which folder holds it, and the host resolves it through the account's catalog and the caller's permissions.
- A book without `saga` is a book as it always was. The saga adds nothing to it (`legacy`), and nothing about it changes.
- A volume of a project is always on the device that has the project. A volume of an older saga (a repository of its own) can be added only on a device where its working copy is.
- Changes that span the saga and a volume of one project are one commit. Only an older saga of linked repositories needs two, and a multi-repository ChangeSet then keeps a journal of them (see [Editorial memory](editorial-memory.md#changesets)).
