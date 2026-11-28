import type { DesignRoom, DesignRoomPoint } from "../autopilot/types.js";
import { asRecord } from "../util/json.js";

/**
 * What a design keeps of the room of the wildcards at its other points (#132, `DesignRoom`), as the reading of a state needs it: nothing else, so that what reads a state
 * carries no more of the room than this. When the room is due and how the steps read it is `design-room-points.ts`; the steps are `design-room.ts`.
 */

/** What a design keeps of the ideas accepted at one point, at most. */
export const DESIGN_ROOM_IDEAS_CHARACTERS = 20_000;

/** What a design keeps of its room (`DesignRoom`), from a file: what `normalizeDesign` adds; an engine before it leaves it out. */
export function normalizeDesignRoom(source: Record<string, unknown>): { room?: DesignRoom } {
  const raw = asRecord(source.room);
  const room: DesignRoom = {};
  for (const key of ["asked", "ideas"] as const) {
    const from = asRecord(raw[key]);
    const kept: Partial<Record<DesignRoomPoint, string>> = {};
    for (const point of ["pitches", "review", "complete"] as const) {
      const text = from[point];
      if (typeof text === "string" && text.trim()) kept[point] = text.trim().slice(0, DESIGN_ROOM_IDEAS_CHARACTERS);
    }
    if (Object.keys(kept).length) room[key] = kept;
  }
  if (Number.isInteger(raw.breaks) && (raw.breaks as number) > 0) room.breaks = Math.min(raw.breaks as number, 100);
  return Object.keys(room).length ? { room } : {};
}
