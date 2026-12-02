/**
 * What a screen reader and a keyboard need of a rendered screen, checked on the DOM as the test rendered it (mandate 2 §26, A75): a label belongs to a
 * control, every field and every button has a name, no id is used twice, every `aria-labelledby` / `aria-describedby` / `aria-controls` names an element
 * that is there, an image says what it is, and the headings do not skip a level. Each problem is a line that says where it is, so a failure reads as
 * the list of what to correct. Nothing here replaces looking at the screen: it catches what is wrong in the markup.
 */

const FIELDS = "input:not([type=hidden]), textarea, select, [role=combobox], [role=switch], [role=slider], [role=spinbutton], [role=checkbox]:not(input), [role=radio]:not(input), [role=textbox]:not(input):not(textarea)";

function describe(element: Element): string {
  const tag = element.tagName.toLowerCase();
  const hint = element.getAttribute("data-testid") ?? Array.from(element.attributes).find((attribute) => attribute.name.startsWith("data-"))?.name ?? element.getAttribute("placeholder") ?? element.getAttribute("type") ?? "";
  return `${tag}${hint ? ` [${hint}]` : ""}${element.textContent?.trim() ? ` «${element.textContent.trim().slice(0, 40)}»` : ""}`;
}

/** Whether the element is out of the accessibility tree (hidden, or inside something hidden). */
function hidden(element: Element): boolean {
  return Boolean(element.closest("[hidden], [aria-hidden='true'], [inert]")) || (element as HTMLElement).style?.display === "none";
}

function named(element: Element): boolean {
  const labelledBy = (element.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map((id) => element.ownerDocument.getElementById(id)?.textContent?.trim() ?? "").join("");
  const labels = "labels" in element ? Array.from((element as HTMLInputElement).labels ?? []).map((label) => label.textContent?.trim() ?? "").join("") : "";
  return Boolean(element.getAttribute("aria-label")?.trim() || labelledBy || labels || element.getAttribute("title")?.trim());
}

/** The problems of accessibility of what is rendered under `root` (the whole document by default); empty when there are none. */
export function accessibilityProblems(root: ParentNode = document): string[] {
  const document = root instanceof Document ? root : (root as Element).ownerDocument;
  const all = <T extends Element = HTMLElement>(selector: string) => Array.from(root.querySelectorAll<T>(selector)).filter((element) => !hidden(element));
  const problems: string[] = [];
  for (const label of all<HTMLLabelElement>("label")) if (!label.control && !label.querySelector(FIELDS)) problems.push(`a label without a control: «${label.textContent?.trim()}»`);
  const ids = Array.from(root.querySelectorAll("[id]")).map((element) => element.id);
  for (const id of new Set(ids.filter((id, index) => ids.indexOf(id) !== index))) problems.push(`the id «${id}» is used more than once`);
  for (const element of Array.from(root.querySelectorAll("[aria-labelledby], [aria-describedby], [aria-controls]"))) {
    for (const attribute of ["aria-labelledby", "aria-describedby", "aria-controls"]) {
      // A closed disclosure may name a panel that is not rendered while it is closed (as axe-core allows it).
      if (attribute === "aria-controls" && element.getAttribute("aria-expanded") === "false") continue;
      for (const id of (element.getAttribute(attribute) ?? "").split(/\s+/).filter(Boolean)) if (!document.getElementById(id)) problems.push(`${describe(element)}: ${attribute} names «${id}», which is not there`);
    }
  }
  for (const field of all(FIELDS)) if (!named(field)) problems.push(`a field without a name: ${describe(field)}`);
  for (const button of all("button, [role=button], a[href], [role=link], [role=tab], [role=menuitem]")) {
    if (!button.textContent?.trim() && !named(button) && !button.querySelector("img[alt]:not([alt=''])")) problems.push(`a ${button.tagName.toLowerCase() === "a" ? "link" : "button"} without a name: ${describe(button)}`);
  }
  for (const image of all<HTMLImageElement>("img")) if (!image.hasAttribute("alt")) problems.push(`an image without alt: ${image.getAttribute("src") ?? ""}`);
  let previous = 0;
  for (const heading of all("h1, h2, h3, h4, h5, h6, [role=heading]")) {
    const level = Number(heading.getAttribute("aria-level") ?? heading.tagName.slice(1));
    if (!Number.isFinite(level)) continue;
    if (previous && level > previous + 1) problems.push(`the heading «${heading.textContent?.trim().slice(0, 60)}» is h${level} after an h${previous}: a level is skipped`);
    previous = level;
  }
  return problems;
}
