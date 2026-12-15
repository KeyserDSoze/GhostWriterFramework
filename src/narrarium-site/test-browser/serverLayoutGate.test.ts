import { describe, expect, it } from "vitest";
import { SERVER_FEATURE_LAYOUT_2 } from "narrarium-engine";
import { ServerUpdateRequiredError, assertServerHandlesLayout } from "@/autopilot/serverUpdate";

// A server that does not announce layout 2 would host the root of a project as if it were a book: a book of a project is not moved to it.
describe("a book of a project and a server that does not know the layout", () => {
  const old = { serverVersion: "0.2.4", features: [] as string[] };
  const current = { serverVersion: "0.2.5", features: [SERVER_FEATURE_LAYOUT_2] };

  it("refuses a book with a root on a server without the feature", () => {
    expect(() => assertServerHandlesLayout(old, { root: "books/book_001" })).toThrow(ServerUpdateRequiredError);
  });

  it("accepts it on a server with the feature, and a book at the root anywhere", () => {
    expect(() => assertServerHandlesLayout(current, { root: "books/book_001" })).not.toThrow();
    expect(() => assertServerHandlesLayout(old, {})).not.toThrow();
    expect(() => assertServerHandlesLayout(old, { root: "" })).not.toThrow();
  });
});
