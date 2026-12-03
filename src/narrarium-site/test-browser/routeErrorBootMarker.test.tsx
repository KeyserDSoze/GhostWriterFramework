import { cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import "@/i18n";
import { RouteErrorFallback } from "@/components/layout/RouteErrorFallback";

// The screen of the first opening (boot/splash.js) gives way to a page that could not load as soon as the page's own message is on screen: it knows it by this marker.

afterEach(cleanup);

describe("a route that could not be shown", () => {
  it("carries the marker the screen of the first opening looks for, in the page and in the shell", async () => {
    for (const inShell of [false, true]) {
      const router = createMemoryRouter([{ path: "/", element: <div />, errorElement: <RouteErrorFallback inShell={inShell} />, loader: () => { throw new Error("The page broke"); } }]);
      const { container, unmount } = render(<RouterProvider router={router} />);
      await screen.findByText("The page broke");
      expect(container.querySelectorAll("[data-route-error]")).toHaveLength(1);
      unmount();
    }
  });
});
