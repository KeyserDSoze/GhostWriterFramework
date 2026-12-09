import { describe, expect, it } from "vitest";
import type { AutopilotTaskKind } from "narrarium-engine";
import { followTargetOf, samePage, type FollowChapter } from "@/autopilot/followTarget";

const CHAPTERS: FollowChapter[] = [
  { slug: "001-the-glass-harbor", paragraphs: ["001", "002"] },
  { slug: "002-low tide", paragraphs: ["001"] },
];
const step = (task: AutopilotTaskKind, patch: { chapterNumber?: number; sceneNumber?: number } = {}) => ({ id: `activity_${task}`, task, ...patch });
const target = (task: AutopilotTaskKind, patch: { chapterNumber?: number; sceneNumber?: number } = {}, chapters: readonly FollowChapter[] = CHAPTERS) => followTargetOf(step(task, patch), { bookId: "book 1", chapters });

describe("the page a step leads to", () => {
  it("is the scene when a step writes one the book has, and the chapter when it has not that scene", () => {
    expect(target("write", { chapterNumber: 1, sceneNumber: 2 })).toEqual({ href: "/app/books/book%201/chapters/001-the-glass-harbor/paragraphs/002", kind: "scene", chapter: 1, scene: 2 });
    expect(target("write", { chapterNumber: 1, sceneNumber: 3 })).toEqual({ href: "/app/books/book%201/chapters/001-the-glass-harbor", kind: "chapter", chapter: 1 });
    expect(target("scenes", { chapterNumber: 2 })).toEqual({ href: "/app/books/book%201/chapters/002-low%20tide", kind: "chapter", chapter: 2 });
  });

  it("is the chapter for the director, the repairs, the consolidation and the changes of the chapters after", () => {
    for (const task of ["director-review", "repair", "consolidate", "impact", "revise"] as const) {
      expect(target(task, { chapterNumber: 2 }), task).toEqual({ href: "/app/books/book%201/chapters/002-low%20tide", kind: "chapter", chapter: 2 });
    }
  });

  it("is the evaluations of the chapter for the simulated readers and the specialists", () => {
    for (const task of ["reader", "readers-summary", "specialists"] as const) {
      expect(target(task, { chapterNumber: 1 }), task).toEqual({ href: "/app/books/book%201/chapters/001-the-glass-harbor/reader-evaluations", kind: "readers", chapter: 1 });
    }
  });

  it("is the entry of the chapter in the Synopsis while the book does not have the chapter yet", () => {
    expect(target("write", { chapterNumber: 3, sceneNumber: 1 })).toEqual({ href: "/app/books/book%201/planning#outline-chapter-3", kind: "synopsis", chapter: 3 });
    expect(target("scenes", { chapterNumber: 1 }, [])).toEqual({ href: "/app/books/book%201/planning#outline-chapter-1", kind: "synopsis", chapter: 1 });
  });

  it("is the Synopsis for the concept and the plan, and the entry of the chapter when the step names one", () => {
    for (const task of ["concept", "plan", "plan-review", "replan", "plan-reader"] as const) {
      expect(target(task), task).toEqual({ href: "/app/books/book%201/planning", kind: "synopsis" });
    }
    expect(target("summarize-imported", { chapterNumber: 4 })).toEqual({ href: "/app/books/book%201/planning#outline-chapter-4", kind: "synopsis", chapter: 4 });
  });

  it("is the step on the Autopilot page for the last judgement and for what has no page of its own, and when a chapter step does not say its chapter", () => {
    for (const task of ["final", "book-corrections", "freeze"] as const) {
      expect(target(task), task).toEqual({ href: "/app/books/book%201/autopilot#task-activity_" + task, kind: "autopilot" });
    }
    expect(target("write")).toEqual({ href: "/app/books/book%201/autopilot#task-activity_write", kind: "autopilot" });
    expect(target("director-review", { chapterNumber: 0 })).toEqual({ href: "/app/books/book%201/autopilot#task-activity_director-review", kind: "autopilot" });
  });

  it("matches a chapter by the number its folder starts with, not by its position", () => {
    const sparse: FollowChapter[] = [{ slug: "005-the-gate", paragraphs: [] }];
    expect(target("write", { chapterNumber: 5 }, sparse)).toEqual({ href: "/app/books/book%201/chapters/005-the-gate", kind: "chapter", chapter: 5 });
    expect(target("write", { chapterNumber: 1 }, sparse).kind).toBe("synopsis");
  });
});

describe("the page a step of the pilot (an editorial step) leads to", () => {
  it("is the Synopsis for the description of the book, and the entry of the chapter while the chapter is not in the book", () => {
    expect(target("editorial")).toEqual({ href: "/app/books/book%201/planning", kind: "synopsis" });
    expect(target("editorial", { chapterNumber: 3 })).toEqual({ href: "/app/books/book%201/planning#outline-chapter-3", kind: "synopsis", chapter: 3 });
  });

  it("is the chapter once the book has it, and its scene when the step is about one the book has", () => {
    expect(target("editorial", { chapterNumber: 2 })).toEqual({ href: "/app/books/book%201/chapters/002-low%20tide", kind: "chapter", chapter: 2 });
    expect(target("editorial", { chapterNumber: 1, sceneNumber: 2 })).toEqual({ href: "/app/books/book%201/chapters/001-the-glass-harbor/paragraphs/002", kind: "scene", chapter: 1, scene: 2 });
  });
});

describe("whether two addresses are the same page", () => {
  it("is so when only the place in the page differs", () => {
    expect(samePage("/app/books/b/planning#outline-chapter-3", "/app/books/b/planning")).toBe(true);
    expect(samePage("/app/books/b/planning/studio", "/app/books/b/planning")).toBe(false);
    expect(samePage("/app/books/b/chapters/001-a", "/app/books/b/chapters/002-b")).toBe(false);
  });
});
