import { matchRoutes } from "react-router-dom";
import { afterAll, describe, expect, test } from "vitest";
import { router } from "@/router";

afterAll(() => router.dispose());

function routePath(pathname: string): string | undefined {
  const matches = matchRoutes(router.routes, pathname);
  return matches?.[matches.length - 1]?.route.path;
}

describe("Settings › Appearance", () => {
  test("/app/settings/appearance is a registered page, not the not-found fallback", () => {
    expect(routePath("/app/settings/appearance")).toBe("settings/appearance");
  });

  test("a misspelt address is still the in-app not-found page", () => {
    expect(routePath("/app/settings/apearance")).toBe("*");
  });
});
