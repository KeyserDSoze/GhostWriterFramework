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

### A page that runs an older release than the site (#133)

Until 0.156.0 the checks and the registration lived in the chunk `pwaManager`, which no install kept. A page served from the cache of release R, after the site moved to R', asked the network for `assets/pwaManager-*.js` and got 404: `vite:preloadError`, the dialog «This page runs an older version», no worker ever registered, and «Reload now» reloaded the same cached pages (the worker serves navigations from its cache first): a loop that no reload ends. The browser's own looks at `sw.js?v=R` failed too (the imported manifest was R', "Precache release mismatch"). Reproduced in a real Chromium with the real 0.153.0 and 0.156.0 builds (`e2e/pwa-stale-loop.spec.ts`, `PWA_BUILD_OLD` / `PWA_BUILD_NEW`; `PWA_REPRODUCE=1` shows the loop against a release without the fix).

- The chunk graph of `pwaManager` is now part of the precache and of the critical list (`generate-precache.mjs` fails if it is not in the Vite manifest): a page of a release always has the code that looks for the next one.
- A release **takes over only when its precache is whole**: `SKIP_WAITING` first completes the rest (`cacheRemaining`) and, if a file cannot be had, reports `activate-refused` (the file, the status, the reason) and does not take over. The page says so («The new version has not finished downloading…»; Check for updates / Reinstall the app files).
- A waiting worker older than the site's version is replaced by the newer one (`updateCheck.ts`, `waitingVersion`), and a retry runs a check instead of registering the release that failed (it may be gone).
- When the browser looks again at a registration for a release the site has left (the manifest it imports is newer than the `?v=` it was registered for), the worker **migrates**: it installs the release of the manifest and takes over by itself once it holds it. This is what ends the loop of an old release (0.150.0 to 0.156.0) with no action of the author but the «Reload now» of its dialog.
- **One press ends on the new version** (`pwa.ts` `applyUpdateNow`, `pwaManager.ts` `moveToNewest`): offline nothing is changed, and the prompt says so; online the worker is asked for the newest release and given 20 s to take over; if it does not, or it was refused, `healStalePage` reinstalls the app files (`lib/staleHeal.ts`: the same as the «Reinstall the app files» button) once `version.json` is known to be newer than the page. A page that reloads and is still the release the press was made on (`sessionStorage` marker `narrarium-update-attempt`) is a loop: the files are reinstalled, once. A page that could not load a chunk (`noteStaleChunk`) heals by itself at most once in 10 minutes (`narrarium-stale-healed-at`).
- None of these goes over an autopilot that runs in the tab or an unsaved edit by itself: the author is asked (the prompt) and the save runs first, as in the normal update. Books, settings, local storage and IndexedDB are never touched.
- The normal update (the new release installed next to the old one, switch when it is whole) is unchanged.

### What the app does not do

- It does not update by itself over an autopilot that runs in the tab.
- It does not depend on GitHub: the check and the install read the site's own files.
- A phone that runs a release older than this mechanism (before 0.150.0) cannot be reached by it: it updates through the prompt of its own version, which is the same as before. A phone on 0.150.0 to 0.156.0 is reached by the migration above, which needs the browser to look at its service worker again (on a reload, and GitHub Pages lets it keep the imported manifest for up to 10 minutes).

### Tests

`test/spaFallback.test.mjs` and `test/appPagesPrecache.test.mjs` (the worker and the critical list), `test-browser/updateCheck.test.ts` (each outcome of a check), `test-browser/pwaUpdateManager.test.ts` (the triggers, the reports, the retries), `test-browser/pwaUpdateUi.test.tsx` (the page, the chip, the prompt, the reinstall) and `test/serviceWorkerLogic.test.mjs` (the worker run in a stub of its scope: install, migration, refusal), `test-browser/staleHeal.test.ts` (when the files are replaced and when not), `e2e/pwa-stale-loop.spec.ts` (the loop, one press, offline, a loop that survives a reload) and `e2e/pwa-update.spec.ts`: a real Chromium at 390x844 with touch and a real service worker against a site whose build is switched while the app runs (`e2e/helpers/site.ts`): the check, the install that waits, the prompt and the chip, the update; a critical file that fails (the failure, the file named, the retry that recovers) and one that is not critical; offline and an error of the site; a save that fails; the reinstall. With `PWA_PREVIOUS_DIST` naming the `dist` of an older release it also updates that real release to the build under test.
