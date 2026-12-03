import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import { fileURLToPath } from "node:url";

/**
 * The screen of the first opening (boot/splash.html, .css and .js) as `index.html` carries it: written in the page itself, so that it is on screen before any script of the app
 * has been downloaded. `index.html` holds two placeholders and vite.config.ts fills them in for every page it builds from it, like the Content-Security-Policy (csp.ts): the style
 * and the markup come before the app's root (the screen is first in the page, over it), the script after it (it watches the root, which must be there when it runs).
 */
export const BOOT_SPLASH_PLACEHOLDER = "%NARRARIUM_BOOT_SPLASH%";
export const BOOT_SCRIPT_PLACEHOLDER = "%NARRARIUM_BOOT_SCRIPT%";

const here = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8").trim();
/** The page carries the script and the style minified (the screen is part of every page of the app); the sources stay readable and are what the tests run. */
const minified = (name: string, loader: "js" | "css") => transformSync(here(name), { loader, minify: true, target: "es2017" }).code.trim();

export function bootSplashMarkup(): string {
  return `<style id="boot-splash-style">${minified("./splash.css", "css")}</style>\n    ${here("./splash.html")}`;
}

export function bootSplashScript(): string {
  return `<script id="boot-splash-script">${minified("./splash.js", "js")}</script>`;
}
