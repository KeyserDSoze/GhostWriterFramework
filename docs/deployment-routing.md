# Narrarium deployment routing

Narrarium is hosted on GitHub Pages and uses React Router's browser-history URLs.

## Supported contract

- Finite entry points such as `/`, `/app/`, `/app/books/`, `/app/patch-notes/`, `/login/`, `/docs/`, and every published `/docs/<slug>/` page have physical HTML files and return HTTP 200.
- Repository-derived deep links such as `/app/books/<book-id>/chapters/<chapter-id>` are unbounded and cannot have physical files generated ahead of time.
- GitHub Pages returns the shared `404.html` application shell for those dynamic paths. The initial origin status is therefore 404, but the shell keeps the original URL and React Router opens the requested book location.
- Once the PWA controls the page, its service worker serves the cached application shell for navigation requests, including dynamic deep links.

This is an intentional hosting tradeoff. A browser refresh retains the current dynamic location. HTTP monitors, link-preview crawlers, and clients that reject a 404 before running JavaScript will not treat dynamic routes as successful responses.

## Rejected alternatives

- Hash routing would change canonical and shared URLs to `/#/app/...`, complicate PWA navigation and OAuth fragments, and leave existing clean deep links returning 404.
- A true HTTP 200 for every clean dynamic route requires a host or edge layer with an unmatched-route rewrite to `/index.html`. The project has explicitly chosen to remain entirely on GitHub Pages.
- A JavaScript redirect in `404.html` cannot change the status of the initial response and adds an unnecessary navigation round trip.

If the hosting constraint changes, retain the clean BrowserRouter URLs and add a server-side SPA fallback rather than migrating to hash routing.

## Updates of the installed app

Narrarium is a PWA on GitHub Pages. A deployment replaces the files of the site, and a browser that already has the app keeps its own copy of them (the service worker `sw.js`) until it finds that the site serves a newer version and installs it. This is the contract of that mechanism and of what the app says about it; the page for the author is **Settings › App and updates**.

### The mechanism

- The app registers `sw.js?v=<its version>` once the page has loaded (`pwa.ts`, then the chunk `pwaManager.ts`), with `updateViaCache: "none"`. GitHub Pages lets browsers keep every file for 10 minutes and that cannot be changed, so every request that matters skips the HTTP cache: `version.json?_=<time>` is fetched with `no-store`, the service worker's own files with `cache: "reload"`.
- A **check** asks the site for `version.json`. When it names a newer version than the app's, the worker of that version (`sw.js?v=<new>`) is registered and installs; installed, it **waits** while the old version runs, and the author takes it (the prompt, the chip in the top bar, the page «App and updates») or not. Only `SKIP_WAITING` makes it take over; the page then reloads with it, unless an autopilot runs in the tab and the author did not ask for the update there.
- The check runs at load, every five minutes, and at the moments a phone gives an installed app back from the background without loading it again (its timers sleep meanwhile): `visibilitychange`, `pageshow`, `focus` and `online`. The bursts are limited to one a minute; `online` and the check by hand never wait.
- `runUpdateCheck` (`lib/updateCheck.ts`) is pure and says what it found: `up-to-date`, `waiting`, `installing` (`stalled` after two minutes), `install-failed` (the file, what the site answered, why), `site-unreachable` (the network, the status, an answer with no version), `offline`, `register-failed`, `unsupported`. The page keeps it in the update store with the time of the check and the version the site said, and says it in words.

### The install

- `precache-manifest.js` lists the files the worker keeps for a release: `__NARRARIUM_PRECACHE__` (the pages and the shell of the public site, the entry and the app's, the icons: 152 files, 2.75 MB, 1.23 MB over the wire in 0.148.0, against 145 and 2.61 MB in 0.136.0), and from 0.150.0 `__NARRARIUM_CRITICAL__`: the pages of the app, the manifest, and the entry of the app with the files it imports (11 files, 0.76 MB, 0.24 MB over the wire). **The install waits for these only**; the rest of the precache is fetched after it, one file at a time, when the page sees the release installed (`CACHE_REMAINING`, a first install included), at every start of the app (the worker keeps what it holds and fetches what is missing, so a phone that was put away in the middle of it finishes next time) and when the app shell is asked for (`CACHE_APP_SHELL_ASSETS`). A file of the rest that fails does not fail the release.
- A file is fetched with a timeout (60 s) and up to three attempts for what can pass (a dropped connection, a timeout, 408, 429, 5xx); a 4xx is final. The install still fails as a whole when a critical file cannot be had: a release that is not whole is never the one that takes over.
- The worker **reports** its install on the channel `narrarium-sw` (`NARRARIUM_SW`: `install-started`, `install-ok`, `install-failed` with the URL, the status (0: none) and the reason `http`, `network` or `timeout`, `background-done`). The page keeps it, says which file failed, and **retries** the install by itself after 15 s, 1 min, 5 min and 15 min while it is online; the check by hand starts the tries over.

### When an update cannot start

`activateAvailableUpdate` saves what is being edited first. When that fails (`lastSaveFailure`), the update does not start, the prompt opens and says so with what the save said and that what is not saved stays in the local working copy of the book; **Update anyway** goes on (`force`), and **Open the conflict window** runs the sync of the book when it has one. It is never silent, wherever the update was asked for (the menu, the chip, the prompt, the page).

### The way out

**Reinstall the app files** (`reinstallAppFiles`, in the page «App and updates» and in the page of a route that failed): the service worker is unregistered, the caches whose names start with `narrarium-` are deleted, and the page reloads from the network and installs again as a first visit does. The books, the settings, local storage and IndexedDB are not touched, and the confirmation says so. It lives in the entry of the app, because the pages that say that something failed may be the ones whose files are gone.

### What the app does not do

- It does not update by itself over an autopilot that runs in the tab.
- It does not depend on GitHub: the check and the install read the site's own files.
- A phone that runs a release older than this mechanism cannot be reached by it: it updates through the prompt of its own version, which is the same as before.

### Tests

`test/spaFallback.test.mjs` and `test/appPagesPrecache.test.mjs` (the worker and the critical list), `test-browser/updateCheck.test.ts` (each outcome of a check), `test-browser/pwaUpdateManager.test.ts` (the triggers, the reports, the retries), `test-browser/pwaUpdateUi.test.tsx` (the page, the chip, the prompt, the reinstall) and `e2e/pwa-update.spec.ts`: a real Chromium at 390x844 with touch and a real service worker against a site whose build is switched while the app runs (`e2e/helpers/site.ts`): the check, the install that waits, the prompt and the chip, the update; a critical file that fails (the failure, the file named, the retry that recovers) and one that is not critical; offline and an error of the site; a save that fails; the reinstall. With `PWA_PREVIOUS_DIST` naming the `dist` of an older release it also updates that real release to the build under test.
