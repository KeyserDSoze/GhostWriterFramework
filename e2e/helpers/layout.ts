import { expect, type Locator, type Page } from "@playwright/test";

// Measures for the specs that check a layout on a phone: where a control is on the screen, and that none covers another.

export interface Box { left: number; top: number; right: number; bottom: number; width: number; height: number }
export const boxOf = async (target: Locator): Promise<Box> => {
  const box = await target.boundingBox();
  if (!box) throw new Error("not on the screen");
  return { left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height, width: box.width, height: box.height };
};
export const overlap = (a: Box, b: Box) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
export const describe = (name: string, box: Box) => `${name} [${Math.round(box.left)},${Math.round(box.top)} ${Math.round(box.width)}x${Math.round(box.height)}]`;

/** No two of the boxes cover each other: a control never hides another, whatever is fixed to the screen. */
export function expectNoOverlap(boxes: Array<[string, Box]>): void {
  for (let first = 0; first < boxes.length; first += 1) {
    for (let second = first + 1; second < boxes.length; second += 1) {
      expect(overlap(boxes[first][1], boxes[second][1]), `${describe(boxes[first][0], boxes[first][1])} covers ${describe(boxes[second][0], boxes[second][1])}`).toBe(false);
    }
  }
}

/** Every box is entirely on the screen. */
export function expectOnScreen(page: Page, boxes: Array<[string, Box]>): void {
  const size = page.viewportSize()!;
  for (const [name, box] of boxes) {
    expect(box.left, `${describe(name, box)} leaves the left edge`).toBeGreaterThanOrEqual(-0.5);
    expect(box.right, `${describe(name, box)} leaves the right edge`).toBeLessThanOrEqual(size.width + 0.5);
    expect(box.top, `${describe(name, box)} leaves the top`).toBeGreaterThanOrEqual(-0.5);
    expect(box.bottom, `${describe(name, box)} leaves the bottom`).toBeLessThanOrEqual(size.height + 0.5);
  }
}

