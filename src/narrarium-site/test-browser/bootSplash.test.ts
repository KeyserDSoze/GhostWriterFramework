import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The screen that covers the first opening of the app (boot/splash.*, written into index.html): it shows only if loading takes a while, says in three steps what is being done
// (downloading the app, getting it ready, opening the page) from what the page really reports, never claims 100 % before the first page is on screen, lets the ghost change colour,
// and gives way at once to an error or to a page that cannot load. It is plain script inlined in the page: these tests run it in jsdom with a fake clock.

const MARKUP = readFileSync(resolve(process.cwd(), "boot/splash.html"), "utf8");
const SCRIPT = readFileSync(resolve(process.cwd(), "boot/splash.js"), "utf8");

const ENTRY = "https://app.test/assets/index-1.js";
const STATIC = [ENTRY, "https://app.test/assets/framework-1.js", "https://app.test/assets/index-1.css"];
const SHOW_AFTER = 400;
const MIN_SHOWN = 600;

let loaded: string[] = [];
let observer: ((list: { getEntries: () => Array<{ name: string }> }) => void) | null = null;
let reload = vi.fn();

function page(options: { language?: string | null; navigatorLanguage?: string; dark?: boolean; usePerformanceObserver?: boolean } = {}) {
  document.documentElement.className = options.dark ? "dark" : "";
  document.documentElement.removeAttribute("data-boot-splash");
  document.head.innerHTML = [
    `<script type="module" src="${STATIC[0]}"></script>`,
    `<link rel="modulepreload" href="${STATIC[1]}">`,
    `<link rel="stylesheet" href="${STATIC[2]}">`,
  ].join("");
  document.body.innerHTML = `${MARKUP}<div id="root"></div>`;
  localStorage.clear();
  if (options.language) localStorage.setItem("narrarium-language", options.language);
  Object.defineProperty(navigator, "language", { value: options.navigatorLanguage ?? "en-US", configurable: true });
  Object.defineProperty(navigator, "languages", { value: [options.navigatorLanguage ?? "en-US"], configurable: true });
  loaded = [];
  observer = null;
  vi.spyOn(performance, "getEntriesByType").mockImplementation(() => loaded.map((name) => ({ name })) as unknown as PerformanceEntryList);
  if (options.usePerformanceObserver) {
    vi.stubGlobal("PerformanceObserver", class { constructor(callback: typeof observer) { observer = callback; } observe() {} disconnect() {} });
  } else {
    vi.stubGlobal("PerformanceObserver", undefined);
  }
  reload = vi.fn();
  vi.stubGlobal("location", { ...window.location, reload });
  (0, eval)(SCRIPT);
}

const splash = () => document.getElementById("boot-splash");
const state = () => splash()?.getAttribute("data-boot-state");
const root = () => document.getElementById("root") as HTMLElement;
const steps = () => [...document.querySelectorAll<HTMLElement>("#boot-steps li")].map((item) => `${item.dataset.step}:${item.dataset.state}`);
const stepText = (name: string) => document.querySelector(`#boot-steps li[data-step="${name}"] .boot-step-text`)?.textContent;
const percent = () => Number(document.querySelector("[role=progressbar]")?.getAttribute("aria-valuenow"));
const advance = (ms: number) => vi.advanceTimersByTime(ms);
const download = () => { loaded = [...STATIC]; };
const appStarts = async () => { root().innerHTML = '<main role="status">Loading</main>'; await Promise.resolve(); };
const routeReady = async () => { root().innerHTML = '<span data-route-ready="HomePage"></span><h1>Home</h1>'; await Promise.resolve(); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(new Date("2026-12-03T10:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  document.head.innerHTML = "";
});

describe("when it shows", () => {
  it("does not show at all for a page that is ready at once, and leaves nothing behind", async () => {
    page();
    advance(100);
    download();
    await appStarts();
    await routeReady();
    advance(200);
    expect(splash()).toBeNull();
    expect(document.documentElement.getAttribute("data-boot-splash")).toBe("skipped");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is hidden for the first moments and shows once the page is still loading, with the first step in progress and the vote of none", () => {
    page();
    expect(state()).toBe("waiting");
    advance(SHOW_AFTER - 1);
    expect(state()).toBe("waiting");
    advance(2);
    expect(state()).toBe("shown");
    expect(steps()).toEqual(["download:current", "prepare:pending", "open:pending"]);
    expect(percent()).toBeLessThan(40);
  });

  it("stays at least a moment once it showed, also when the page was ready right after: it is not a flash", async () => {
    page();
    advance(SHOW_AFTER + 50);
    download();
    await appStarts();
    await routeReady();
    advance(300);
    expect(splash()).not.toBeNull();
    expect(state(), "the page is there and can be used: the screen finishes without taking the touches").toBe("finishing");
    advance(1500);
    expect(splash()).toBeNull();
    expect(document.documentElement.getAttribute("data-boot-splash")).toBe("shown");
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("what it says is what the page reports", () => {
  it("ticks the three steps in order: the files of the page downloaded, the app started, the first page ready — and never reaches 100 before the last", async () => {
    page();
    advance(SHOW_AFTER + 100);
    expect(steps()).toEqual(["download:current", "prepare:pending", "open:pending"]);
    advance(3000);
    expect(steps()).toEqual(["download:current", "prepare:pending", "open:pending"]);
    expect(percent()).toBeLessThan(45);

    download();
    advance(1000);
    expect(steps()).toEqual(["download:done", "prepare:current", "open:pending"]);
    expect(percent()).toBeGreaterThanOrEqual(40);
    expect(percent()).toBeLessThan(70);

    await appStarts();
    advance(1000);
    expect(steps()).toEqual(["download:done", "prepare:done", "open:current"]);
    expect(percent()).toBeGreaterThanOrEqual(70);
    advance(20_000);
    expect(percent()).toBeLessThan(100);
    expect(splash()).not.toBeNull();

    await routeReady();
    advance(1500);
    expect(splash()).toBeNull();
  });

  it("shows the ticks one by one even when everything arrives at once: a step is never skipped past", async () => {
    page();
    advance(SHOW_AFTER + 100);
    download();
    await appStarts();
    await routeReady();
    const seen: string[][] = [];
    for (let at = 0; at < 6; at += 1) {
      seen.push(steps());
      advance(100);
    }
    const doneCount = (list: string[]) => list.filter((item) => item.endsWith(":done")).length;
    expect(doneCount(seen[0])).toBeLessThanOrEqual(1);
    expect(seen.map(doneCount)).toEqual([...seen.map(doneCount)].sort((left, right) => left - right));
    advance(1500);
    expect(splash()).toBeNull();
  });

  it("reads the files that were downloaded from the browser's own report, also through a PerformanceObserver", async () => {
    page({ usePerformanceObserver: true });
    advance(SHOW_AFTER + 100);
    expect(stepText("download")).toBeTruthy();
    observer?.({ getEntries: () => STATIC.map((name) => ({ name })) });
    loaded = [...STATIC];
    advance(800);
    expect(steps()[0]).toBe("download:done");
  });

  it("moves the bar by the files that are really in, and never moves it back when more files turn up", async () => {
    page();
    advance(SHOW_AFTER + 100);
    download();
    await appStarts();
    advance(1000);
    expect(percent(), "the files of the page are not known yet: the bar does not jump to the end").toBeLessThan(90);
    const links = Array.from({ length: 10 }, (_unused, index) => `https://app.test/assets/page-${index}.js`);
    for (const href of links) document.head.insertAdjacentHTML("beforeend", `<link rel="modulepreload" href="${href}">`);
    advance(300);
    const before = percent();
    loaded = [...STATIC, ...links.slice(0, 8)];
    advance(600);
    const middle = percent();
    expect(middle).toBeGreaterThan(before);
    for (let index = 0; index < 10; index += 1) document.head.insertAdjacentHTML("beforeend", `<link rel="modulepreload" href="https://app.test/assets/more-${index}.js">`);
    advance(600);
    expect(percent()).toBeGreaterThanOrEqual(middle);
    expect(percent()).toBeLessThan(100);
  });
});

describe("the ghost", () => {
  it("is a button that changes the ghost's colour at each tap and goes round", () => {
    page();
    advance(SHOW_AFTER + 10);
    const ghost = document.getElementById("boot-ghost") as HTMLButtonElement;
    expect(ghost.tagName).toBe("BUTTON");
    expect(ghost.getAttribute("type")).toBe("button");
    expect(ghost.getAttribute("aria-label")).toBe("Change the ghost's colour");
    const colours = [splash()!.getAttribute("data-ghost")];
    for (let tap = 0; tap < 7; tap += 1) {
      ghost.click();
      colours.push(splash()!.getAttribute("data-ghost"));
    }
    expect(new Set(colours).size, "seven colours, then it goes round").toBe(7);
    expect(colours[7]).toBe(colours[0]);
    expect(colours[1]).not.toBe(colours[0]);
    expect(colours.every((colour) => colour !== null && Number(colour) >= 0 && Number(colour) < 7)).toBe(true);
  });
});

describe("language", () => {
  const TEXTS = ["boot-title", "boot-lead", "boot-hint", "boot-slow"];
  it("is English by default and Italian when the app is set to Italian or the browser is", () => {
    page();
    expect(document.getElementById("boot-title")?.textContent).toBe("Loading");
    expect(splash()?.getAttribute("lang")).toBe("en");
    page({ language: "it" });
    expect(document.getElementById("boot-title")?.textContent).toBe("Caricamento");
    expect(splash()?.getAttribute("lang")).toBe("it");
    expect(stepText("download")).toBe("Scarico l'app");
    expect(stepText("prepare")).toBe("Preparo l'app");
    expect(stepText("open")).toBe("Apro la pagina");
    expect(document.getElementById("boot-ghost")?.getAttribute("aria-label")).toBe("Cambia colore al fantasma");
    expect(document.querySelector("[role=progressbar]")?.getAttribute("aria-label")).toBe("Avanzamento del caricamento");
    page({ navigatorLanguage: "it-IT" });
    expect(document.getElementById("boot-title")?.textContent).toBe("Caricamento");
    page({ language: "en", navigatorLanguage: "it-IT" });
    expect(document.getElementById("boot-title")?.textContent).toBe("Loading");
  });

  it("has every text in both languages", () => {
    const seen: Record<string, string[]> = {};
    for (const language of ["en", "it"]) {
      page({ language });
      seen[language] = [...document.querySelectorAll("#boot-splash [data-boot-text]")].map((element) => `${(element as HTMLElement).dataset.bootText}=${element.textContent}`);
      for (const id of TEXTS) expect(document.getElementById(id)?.textContent?.trim().length, `${language} ${id}`).toBeGreaterThan(0);
    }
    expect(seen.en.map((entry) => entry.split("=")[0])).toEqual(seen.it.map((entry) => entry.split("=")[0]));
    for (let index = 0; index < seen.en.length; index += 1) expect(seen.it[index].split("=")[1], seen.en[index]).not.toBe(seen.en[index].split("=")[1]);
  });
});

describe("accessibility", () => {
  it("says the step in a polite status, and gives the bar its value as a number, without announcing every percent", async () => {
    page();
    advance(SHOW_AFTER + 100);
    const status = document.getElementById("boot-status")!;
    expect(status.getAttribute("role")).toBe("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe("Downloading the app");
    const bar = document.querySelector("[role=progressbar]")!;
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.closest("[aria-live]")).toBeNull();
    download();
    advance(1000);
    expect(status.textContent).toBe("Getting the app ready");
  });
});

describe("when something goes wrong", () => {
  it("gives way at once to a page that could not load, so that its message is seen", async () => {
    page();
    advance(SHOW_AFTER + 800);
    await appStarts();
    root().innerHTML = '<div data-route-error=""><h1>Could not load</h1></div>';
    await Promise.resolve();
    advance(10);
    expect(state()).toBe("leaving");
    advance(400);
    expect(splash()).toBeNull();
  });

  it("says that it is taking longer after fifteen seconds, and gives up its place after a minute", () => {
    page();
    advance(SHOW_AFTER + 10);
    const slow = document.getElementById("boot-slow") as HTMLElement;
    expect(slow.hidden).toBe(true);
    advance(15_000);
    expect(slow.hidden).toBe(false);
    expect(slow.textContent).toMatch(/longer than usual/);
    advance(46_000);
    advance(400);
    expect(splash()).toBeNull();
  });

  it("says that the app could not be downloaded when its own script fails, with a button to try again", () => {
    page({ language: "it" });
    advance(SHOW_AFTER + 10);
    const script = document.querySelector('script[type="module"]')!;
    script.dispatchEvent(new Event("error"));
    expect(state()).toBe("failed");
    const failed = document.getElementById("boot-failed") as HTMLElement;
    expect(failed.hidden).toBe(false);
    expect(failed.textContent).toMatch(/Non riesco a scaricare l'app/);
    const retry = failed.querySelector("button") as HTMLButtonElement;
    expect(retry.textContent).toBe("Riprova");
    retry.click();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(document.getElementById("boot-status")?.textContent).toMatch(/Non riesco a scaricare l'app/);
  });

  it("shows the failure even if the script failed before the splash was due", () => {
    page();
    document.querySelector('script[type="module"]')!.dispatchEvent(new Event("error"));
    expect(state()).toBe("failed");
  });

  it("does not take a page's own failing file for its own: only the app's script, before the app started", async () => {
    page();
    advance(SHOW_AFTER + 10);
    await appStarts();
    document.querySelector('script[type="module"]')!.dispatchEvent(new Event("error"));
    expect(state()).toBe("shown");
  });
});
