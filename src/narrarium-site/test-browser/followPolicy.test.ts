import { afterEach, describe, expect, it } from "vitest";
import { FOLLOW_IDLE_MS, followHold, isTypingIn, readFollowEnvironment } from "@/autopilot/followPolicy";
import { useSaveStore } from "@/store/saveStore";

const calm = { unsaved: false, typing: false, window: false, idleFor: FOLLOW_IDLE_MS };

describe("when the page that follows the autopilot may move", () => {
  it("moves when nothing holds it and the author left the page alone long enough", () => {
    expect(followHold(calm)).toEqual({ reason: null, waiting: false });
  });

  it("waits, without a reason, for the author to leave the page alone", () => {
    expect(followHold({ ...calm, idleFor: FOLLOW_IDLE_MS - 1 })).toEqual({ reason: null, waiting: true });
    expect(followHold({ ...calm, idleFor: 0 })).toEqual({ reason: null, waiting: true });
  });

  it("stays, and says why, with changes that were not saved, while the author types, and while a window is open", () => {
    expect(followHold({ ...calm, unsaved: true })).toEqual({ reason: "unsaved", waiting: false });
    expect(followHold({ ...calm, typing: true })).toEqual({ reason: "typing", waiting: false });
    expect(followHold({ ...calm, window: true })).toEqual({ reason: "window", waiting: false });
  });

  it("says the changes that were not saved before anything else, and a reason even when the author has just touched the page", () => {
    expect(followHold({ unsaved: true, typing: true, window: true, idleFor: 0 }).reason).toBe("unsaved");
    expect(followHold({ ...calm, typing: true, idleFor: 0 })).toEqual({ reason: "typing", waiting: false });
  });
});

describe("whether the focus is where the author writes", () => {
  const input = (type: string) => Object.assign(document.createElement("input"), { type });

  it("is so in a text field of any kind, a text area and an element that can be edited", () => {
    for (const type of ["text", "search", "email", "url", "tel", "password", "number", "date"]) expect(isTypingIn(input(type)), type).toBe(true);
    expect(isTypingIn(document.createElement("textarea"))).toBe(true);
    const editable = document.createElement("div");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    expect(isTypingIn(editable)).toBe(true);
  });

  it("is not on a button, a checkbox, a choice, a list, a link or nothing", () => {
    for (const type of ["button", "checkbox", "radio", "submit", "range", "file", "color"]) expect(isTypingIn(input(type)), type).toBe(false);
    expect(isTypingIn(document.createElement("select"))).toBe(false);
    expect(isTypingIn(document.createElement("a"))).toBe(false);
    expect(isTypingIn(document.createElement("button"))).toBe(false);
    expect(isTypingIn(null)).toBe(false);
  });
});

describe("what the page is like", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    useSaveStore.setState({ current: null });
  });

  it("says how long ago the author touched it", () => {
    expect(readFollowEnvironment(1_000, 4_500).idleFor).toBe(3_500);
    expect(readFollowEnvironment(0, 5_000).idleFor).toBe(5_000);
  });

  it("knows the changes that were not saved from the page that registered its save", () => {
    expect(readFollowEnvironment(0).unsaved).toBe(false);
    useSaveStore.setState({ current: { dirty: true, save: () => true } });
    expect(readFollowEnvironment(0).unsaved).toBe(true);
    useSaveStore.setState({ current: { dirty: false, save: () => true } });
    expect(readFollowEnvironment(0).unsaved).toBe(false);
  });

  it("knows a window that is open, of any of the kinds the app uses, and a field that has the focus", () => {
    expect(readFollowEnvironment(0).window).toBe(false);
    for (const html of ["<div role='dialog'></div>", "<div role='alertdialog'></div>", "<div aria-modal='true'></div>"]) {
      document.body.innerHTML = html;
      expect(readFollowEnvironment(0).window, html).toBe(true);
    }
    document.body.innerHTML = "<textarea id='t'></textarea>";
    (document.getElementById("t") as HTMLTextAreaElement).focus();
    expect(readFollowEnvironment(0)).toMatchObject({ typing: true, window: false });
  });
});
