(function () {
  "use strict";
  var splash = document.getElementById("boot-splash");
  var root = document.getElementById("root");
  if (!splash || !root) return;

  // How it behaves: it shows only if the page is still loading after SHOW_AFTER ms (a page that is ready at once never flashes it) and then stays at least MIN_SHOWN ms; the
  // three steps tick from what the page really reports, one at a time (TICK_EVERY ms apart, so that none is skipped past); the bar moves with the files that are in and, between
  // two reports, by an estimate that never reaches the end of its step; once the page is there it stops taking touches (the page can be used) while it finishes; it gives way to an error at once, says so after SLOW_AFTER ms and gives up its place after GIVE_UP ms.
  var SHOW_AFTER = 400;
  var MIN_SHOWN = 600;
  var TICK_EVERY = 250;
  var CATCH_UP = 120;
  var FRAME = 100;
  var SLOW_AFTER = 15000;
  var GIVE_UP = 60000;
  var LEAVE_MS = 250;
  var BASE = [0, 40, 70, 100];
  var TAU = [1500, 800, 2500];
  var GHOSTS = 7;
  var STEPS = ["stepDownload", "stepPrepare", "stepOpen"];
  var TEXTS = {
    en: {
      region: "Loading Narrarium",
      ghost: "Change the ghost's colour",
      progress: "Loading progress",
      title: "Loading",
      lead: "The first opening is the slowest: the next ones will be faster.",
      hint: "Tap the ghost while you wait.",
      slow: "This is taking longer than usual: check your connection.",
      failed: "Could not download the app. Check your connection and try again.",
      retry: "Try again",
      stepDownload: "Downloading the app",
      stepPrepare: "Getting the app ready",
      stepOpen: "Opening the page"
    },
    it: {
      region: "Caricamento di Narrarium",
      ghost: "Cambia colore al fantasma",
      progress: "Avanzamento del caricamento",
      title: "Caricamento",
      lead: "La prima apertura è la più lenta: le prossime saranno più rapide.",
      hint: "Tocca il fantasma mentre aspetti.",
      slow: "Ci sta mettendo più del solito: controlla la connessione.",
      failed: "Non riesco a scaricare l'app. Controlla la connessione e riprova.",
      retry: "Riprova",
      stepDownload: "Scarico l'app",
      stepPrepare: "Preparo l'app",
      stepOpen: "Apro la pagina"
    }
  };

  function pickLanguage() {
    var saved = null;
    try { saved = localStorage.getItem("narrarium-language"); } catch (error) { saved = null; }
    var wanted = saved ? [saved] : navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || "en"];
    for (var index = 0; index < wanted.length; index += 1) {
      var code = String(wanted[index]).toLowerCase();
      if (code.indexOf("it") === 0) return "it";
      if (code.indexOf("en") === 0) return "en";
    }
    return "en";
  }

  var language = pickLanguage();
  var words = TEXTS[language];
  splash.setAttribute("lang", language);
  var texts = splash.querySelectorAll("[data-boot-text]");
  for (var at = 0; at < texts.length; at += 1) texts[at].textContent = words[texts[at].getAttribute("data-boot-text")];
  var labels = splash.querySelectorAll("[data-boot-aria]");
  for (var label = 0; label < labels.length; label += 1) labels[label].setAttribute("aria-label", words[labels[label].getAttribute("data-boot-aria")]);

  var items = splash.querySelectorAll("#boot-steps li");
  var bar = splash.querySelector("[role=progressbar]");
  var fill = document.getElementById("boot-fill");
  var percentText = document.getElementById("boot-percent");
  var status = document.getElementById("boot-status");
  var slow = document.getElementById("boot-slow");
  var failedBox = document.getElementById("boot-failed");
  var ghost = document.getElementById("boot-ghost");
  var retry = document.getElementById("boot-retry");

  var started = Date.now();
  var elapsed = function () { return Date.now() - started; };
  var seen = {};
  var finished = false;
  var visible = false;
  var shownAt = 0;
  var realStage = 0;
  var shownStage = 0;
  var lastStepAt = 0;
  var stageSince = [0, 0, 0];
  var shown = 0;
  var shownPercent = -1;
  var ghostIndex = 0;
  var timers = [];
  var frame = null;
  var mutations = null;
  var performanceWatch = null;

  function tracked() {
    var nodes = document.querySelectorAll('script[type="module"][src],link[rel="modulepreload"][href],link[rel="stylesheet"][href]');
    var urls = [];
    for (var index = 0; index < nodes.length; index += 1) urls.push(nodes[index].src || nodes[index].href);
    return urls;
  }
  var staticUrls = tracked();
  /** The files the page asked for after it started (the chunks of its first page): what the third step waits for. */
  function laterUrls() {
    return tracked().filter(function (url) { return staticUrls.indexOf(url) < 0; });
  }
  var staticScripts = Array.prototype.slice.call(document.querySelectorAll('script[type="module"][src]'));

  function note(list) {
    for (var index = 0; index < list.length; index += 1) seen[list[index].name] = true;
  }
  function scan() {
    try { note(performance.getEntriesByType("resource")); } catch (error) { /* the page reports nothing: the steps follow the page itself */ }
  }
  function ratioOf(urls) {
    if (!urls.length) return 0;
    var done = 0;
    for (var index = 0; index < urls.length; index += 1) if (seen[urls[index]]) done += 1;
    return done / urls.length;
  }

  function stageNow() {
    if (root.querySelector("[data-route-ready],[data-route-error]")) return 3;
    if (root.firstChild) return 2;
    return ratioOf(staticUrls) >= 1 ? 1 : 0;
  }

  function clearAll() {
    finished = true;
    for (var index = 0; index < timers.length; index += 1) clearTimeout(timers[index]);
    timers = [];
    if (frame !== null) clearInterval(frame);
    frame = null;
    if (mutations) mutations.disconnect();
    if (performanceWatch) performanceWatch.disconnect();
    window.removeEventListener("error", onError, true);
  }
  function later(callback, ms) { timers.push(setTimeout(callback, ms)); }
  function mark(value) { document.documentElement.setAttribute("data-boot-splash", value); }

  function skip() {
    clearAll();
    mark("skipped");
    if (splash.parentNode) splash.parentNode.removeChild(splash);
  }
  function leave() {
    clearAll();
    mark("shown");
    splash.setAttribute("data-boot-state", "leaving");
    setTimeout(function () { if (splash.parentNode) splash.parentNode.removeChild(splash); }, LEAVE_MS);
  }
  function giveWay() {
    if (visible) leave(); else skip();
  }
  function fail() {
    clearAll();
    mark("shown");
    visible = true;
    splash.setAttribute("data-boot-state", "failed");
    failedBox.hidden = false;
    slow.hidden = true;
    status.textContent = words.failed;
  }
  function onError(event) {
    var target = event && event.target;
    if (finished || !target || target.tagName !== "SCRIPT" || root.firstChild) return;
    if (staticScripts.indexOf(target) >= 0) fail();
  }

  function renderSteps() {
    for (var index = 0; index < items.length; index += 1) {
      var state = index < shownStage ? "done" : index === shownStage ? "current" : "pending";
      items[index].setAttribute("data-state", state);
      if (state === "current") items[index].setAttribute("aria-current", "step"); else items[index].removeAttribute("aria-current");
    }
    status.textContent = words[STEPS[Math.min(shownStage, STEPS.length - 1)]];
  }

  function renderBar() {
    var target = 100;
    if (shownStage < 3) {
      var growth = 1 - Math.exp(-(elapsed() - stageSince[shownStage]) / TAU[shownStage]);
      var fraction = Math.max(0.9 * growth, shownStage === 0 ? ratioOf(staticUrls) : shownStage === 2 ? ratioOf(laterUrls()) : 0);
      if (realStage > shownStage) fraction = 0.97;
      target = BASE[shownStage] + (BASE[shownStage + 1] - BASE[shownStage]) * Math.min(fraction, 0.97);
    }
    shown = shownStage >= 3 ? 100 : Math.max(shown, shown + (target - shown) * 0.35);
    var percent = shownStage >= 3 ? 100 : Math.min(99, Math.round(shown));
    if (percent === shownPercent) return;
    shownPercent = percent;
    fill.style.width = percent + "%";
    percentText.textContent = percent + "%";
    bar.setAttribute("aria-valuenow", String(percent));
  }

  function tick() {
    if (finished) return;
    try {
      scan();
      realStage = stageNow();
      var now = elapsed();
      if (document.querySelector("#root [data-route-error]")) { giveWay(); return; }
      if (realStage === 3 && !visible && now < SHOW_AFTER) { skip(); return; }
      // The page is there: it can be used already, so the screen no longer takes the touches that are meant for it while it finishes its last ticks and fades.
      if (realStage === 3 && visible && splash.getAttribute("data-boot-state") === "shown") splash.setAttribute("data-boot-state", "finishing");
      if (realStage > shownStage) {
        if (!visible) {
          shownStage = Math.min(realStage, 2);
          stageSince[shownStage] = now;
          lastStepAt = now;
          renderSteps();
        } else if (now - lastStepAt >= (realStage === 3 ? CATCH_UP : TICK_EVERY)) {
          shownStage += 1;
          stageSince[shownStage] = now;
          lastStepAt = now;
          renderSteps();
        }
      }
      renderBar();
      if (shownStage >= 3 && visible && now - shownAt >= MIN_SHOWN) leave();
      else if (shownStage >= 3 && !visible) skip();
    } catch (error) {
      skip();
    }
  }

  function show() {
    if (finished) return;
    visible = true;
    shownAt = elapsed();
    lastStepAt = shownAt;
    splash.setAttribute("data-boot-state", "shown");
  }

  ghost.addEventListener("click", function () {
    ghostIndex = (ghostIndex + 1) % GHOSTS;
    splash.setAttribute("data-ghost", String(ghostIndex));
    ghost.classList.remove("boot-pop");
    void ghost.offsetWidth;
    ghost.classList.add("boot-pop");
  });
  ghost.addEventListener("animationend", function () { ghost.classList.remove("boot-pop"); });
  retry.addEventListener("click", function () { location.reload(); });

  try {
    if (typeof PerformanceObserver === "function") {
      performanceWatch = new PerformanceObserver(function (list) { note(list.getEntries()); });
      performanceWatch.observe({ type: "resource", buffered: true });
    }
  } catch (error) {
    performanceWatch = null;
  }
  try {
    mutations = new MutationObserver(tick);
    mutations.observe(root, { childList: true, subtree: true });
  } catch (error) {
    mutations = null;
  }
  window.addEventListener("error", onError, true);

  renderSteps();
  scan();
  later(show, SHOW_AFTER);
  later(function () { if (!finished) slow.hidden = false; }, SLOW_AFTER);
  later(giveWay, GIVE_UP);
  frame = setInterval(tick, FRAME);
})();
