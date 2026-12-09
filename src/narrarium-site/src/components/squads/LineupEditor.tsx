import "@/i18n/squads";
import { useId } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { TEAM_ROOM_PRESETS, type Squad, type SquadFamily, type SquadLineup, type SquadProblem, type SquadRoster, type StageKind } from "narrarium-engine";
import { Disclosure } from "@/components/ui/Disclosure";
import { Textarea } from "@/components/ui/textarea";
import { CheckField, FIELD, Field, Problems, ProfileLink, RadioRow, Section } from "@/components/squads/fields";
import { CRITERIA_OF, problemsAt, readerCountOf, withLineup } from "@/components/squads/squadDraft";
import { cn } from "@/lib/utils";

interface Props {
  bookId: string;
  squad: Squad;
  kind: StageKind;
  roster: SquadRoster;
  problems: readonly SquadProblem[];
  readOnly: boolean;
  onChange: (squad: Squad) => void;
}

const FAMILY_PREFIX = /^(?:brainstormer|provocateur|guardian|auditor|director|researcher):/;
const same = (left: string, right: string) => left === right || left.replace(FAMILY_PREFIX, "") === right.replace(FAMILY_PREFIX, "");

interface Member {
  id: string;
  name: string;
  enabled: boolean;
}

/** A list of profiles to choose from (checkboxes: touch-sized, labelled), with the chosen ones as chips that open their own page, the ones that are gone or switched off said, and the rooms of the Team as shortcuts. */
function MemberPicker({ legend, hint, list, chosen, page, pageLabel, rooms, problems, readOnly, onChange }: { legend: string; hint?: string; list: Member[]; chosen: string[]; page: string; pageLabel: string; rooms?: ReadonlyArray<{ id: string; ids: readonly string[] }>; problems: readonly SquadProblem[]; readOnly: boolean; onChange: (ids: string[]) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const known = (value: string) => list.find((entry) => same(entry.id, value));
  const missing = chosen.filter((value) => !known(value));
  const idOf = (entry: Member) => chosen.find((value) => same(value, entry.id)) ?? entry.id;
  const toggle = (entry: Member, on: boolean) => onChange(on ? [...chosen, entry.id] : chosen.filter((value) => !same(value, entry.id)));
  const roomChoice = (room: { ids: readonly string[] }) => list.filter((entry) => entry.enabled && room.ids.some((value) => same(value, entry.id))).map((entry) => entry.id);
  const usable = list.filter((entry) => entry.enabled || chosen.some((value) => same(value, entry.id)));
  return (
    <fieldset className="min-w-0 space-y-2" aria-describedby={describedHint(hint, id, problems)} data-squad-members={page}>
      <legend className="text-sm font-medium">{legend}</legend>
      {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
      {rooms && !readOnly && (
        <div role="group" aria-label={t("squads.editor.room.title")} className="flex flex-wrap gap-2">
          {rooms.map((room) => {
            const ids = roomChoice(room);
            return <button key={room.id} type="button" disabled={ids.length === 0} onClick={() => onChange(ids)} className="min-h-11 rounded-md border border-layer px-3 text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 sm:min-h-9">{t("squads.editor.room.apply", { name: t(`squads.editor.room.${room.id}`) })}</button>;
          })}
          {chosen.length > 0 && <button type="button" onClick={() => onChange([])} className="min-h-11 rounded-md px-3 text-sm text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9">{t("squads.editor.room.clear")}</button>}
        </div>
      )}
      {usable.length === 0 && missing.length === 0 && <p className="text-sm text-muted-foreground">{t("squads.editor.noneEnabled")}</p>}
      <ul className="max-h-64 space-y-0.5 overflow-y-auto pr-1">
        {usable.map((entry) => {
          const on = chosen.some((value) => same(value, entry.id));
          const boxId = `${id}-${entry.id}`;
          return (
            <li key={entry.id} className="flex min-h-11 items-start gap-2 text-sm">
              <input id={boxId} type="checkbox" checked={on} disabled={readOnly || (!entry.enabled && !on)} className="mt-1 h-5 w-5 shrink-0 accent-primary disabled:cursor-not-allowed" onChange={(event) => toggle({ ...entry, id: idOf(entry) }, event.target.checked)} />
              <label htmlFor={boxId} className="min-w-0 cursor-pointer py-0.5">
                {entry.name}
                {!entry.enabled && <span className="block text-xs text-amber-900 dark:text-amber-200">{t("squads.editor.switchedOff", { name: entry.name })}</span>}
              </label>
            </li>
          );
        })}
        {missing.map((value) => (
          <li key={value} className="flex min-h-11 items-start gap-2 text-sm">
            <input id={`${id}-m-${value}`} type="checkbox" checked disabled={readOnly} className="mt-1 h-5 w-5 shrink-0 accent-primary" onChange={() => onChange(chosen.filter((entry) => entry !== value))} />
            <label htmlFor={`${id}-m-${value}`} className="min-w-0 py-0.5 text-amber-900 dark:text-amber-200">{t("squads.editor.missing", { name: value.replace(FAMILY_PREFIX, "").replace(/^custom:/, "") })}</label>
          </li>
        ))}
      </ul>
      {chosen.length > 0 && (
        <div className="flex flex-wrap gap-1.5" data-squad-chips={page}>
          {chosen.map((value) => {
            const entry = known(value);
            const name = entry?.name ?? value.replace(FAMILY_PREFIX, "");
            return <ProfileLink key={value} to={page} label={t("squads.editor.editProfile", { name })}>{name}</ProfileLink>;
          })}
        </div>
      )}
      <Problems id={`${id}-problems`} problems={problems} />
      {list.some((entry) => !entry.enabled) && chosen.length === 0 && <Link to={page} className="inline-flex min-h-9 items-center text-sm text-primary underline-offset-4 hover:underline [@media(pointer:coarse)]:min-h-11">{t("squads.editor.switchOn", { what: pageLabel })}</Link>}
    </fieldset>
  );
}

const describedHint = (hint: string | undefined, id: string, problems: readonly SquadProblem[]) => [hint && `${id}-hint`, problems.length > 0 && `${id}-problems`].filter(Boolean).join(" ") || undefined;

const asNumber = (text: string): number | undefined => {
  const value = Number(text.replace(",", "."));
  return text.trim() !== "" && Number.isFinite(value) ? value : undefined;
};

/** The two lineups of a squad are edited by this one component: who takes part, how the rounds go, what passes, who decides, and the advanced fields. */
export function LineupEditor({ bookId, squad, kind, roster, problems, readOnly, onChange }: Props) {
  const { t } = useTranslation();
  const lineup = squad[kind];
  const family: SquadFamily = squad.family;
  const root = `/app/books/${encodeURIComponent(bookId)}`;
  const name = `${squad.id}-${kind}`;
  const set = (patch: Parameters<typeof withLineup>[2]) => onChange(withLineup(squad, kind, patch));
  const at = (path: string) => problemsAt(problems, kind, path);
  const readers = readerCountOf(lineup);
  const gate = lineup.round.target.readers;
  const validating = kind === "validate";
  const enabledReaders = roster.readers.filter((reader) => reader.enabled);
  const makerIsBrainstormer = family === "design";
  const writers = roster.ghostwriters;
  const roomsFor = (prefix: string) => TEAM_ROOM_PRESETS.filter((room) => room.ids.some((value) => value.startsWith(prefix)));
  const criteria = CRITERIA_OF[family];

  return (
    <div className="space-y-4" data-squad-lineup={kind}>
      <Section title={t("squads.editor.who.title")} summary={undefined} defaultOpen>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-sm font-medium">{t("squads.editor.director")}</span>
            <ProfileLink to={`${root}/director`} label={t("squads.editor.editProfile", { name: roster.director?.name ?? t("squads.editor.director") })}>{roster.director?.name ?? t("squads.editor.director")}</ProfileLink>
            <p className="text-xs text-muted-foreground">{t("squads.editor.directorHelp")}</p>
          </div>
          <Field label={t("squads.editor.brainstormer")} hint={t("squads.editor.brainstormerHelp")} problems={at("brainstormer")}>
            {(props) => (
              <select {...props} className={FIELD} disabled={readOnly} value={lineup.brainstormer ?? ""} onChange={(event) => set({ brainstormer: event.target.value || null })}>
                <option value="">{makerIsBrainstormer ? t("squads.editor.brainstormerBook") : t("squads.editor.none")}</option>
                {roster.brainstormers.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                {lineup.brainstormer && !roster.brainstormers.some((entry) => same(entry.id, lineup.brainstormer!)) && <option value={lineup.brainstormer}>{lineup.brainstormer}</option>}
              </select>
            )}
          </Field>
          <Field label={t("squads.editor.ghostwriter")} hint={t("squads.editor.ghostwriterHelp")} problems={at("ghostwriter")}>
            {(props) => (
              <select {...props} className={FIELD} disabled={readOnly} value={lineup.ghostwriter ?? ""} onChange={(event) => set({ ghostwriter: event.target.value || null })}>
                <option value="">{t("squads.editor.ghostwriterBook")}</option>
                {writers.map((entry) => <option key={entry.slug} value={entry.slug}>{entry.name}</option>)}
                {lineup.ghostwriter && !writers.some((entry) => entry.slug === lineup.ghostwriter) && <option value={lineup.ghostwriter}>{lineup.ghostwriter}</option>}
              </select>
            )}
          </Field>
        </div>
        <MemberPicker legend={t("squads.editor.provocateurs")} list={roster.provocateurs} chosen={lineup.provocateurs} page={`${root}/provocateurs`} pageLabel={t("squads.editor.provocateurs")} rooms={roomsFor("provocateur:")} problems={at("provocateurs")} readOnly={readOnly} onChange={(ids) => set({ provocateurs: ids })} />
        <MemberPicker legend={t("squads.editor.guardians")} list={roster.guardians} chosen={lineup.guardians} page={`${root}/guardians`} pageLabel={t("squads.editor.guardians")} rooms={roomsFor("guardian:").filter((room) => room.id === "defence")} problems={at("guardians")} readOnly={readOnly} onChange={(ids) => set({ guardians: ids })} />
        <MemberPicker legend={t("squads.editor.auditors")} hint={t("squads.editor.auditorsHelp")} list={roster.auditors} chosen={lineup.auditors} page={`${root}/auditors`} pageLabel={t("squads.editor.auditors")} problems={at("auditors")} readOnly={readOnly} onChange={(ids) => set({ auditors: ids })} />
        {(lineup.autoAuditors ?? 0) > 0 && <p className="text-sm text-muted-foreground" data-squad-auto-auditors="">{t("squads.editor.autoAuditors", { count: lineup.autoAuditors })}</p>}

        <fieldset className="min-w-0 space-y-2" data-squad-readers="">
          <legend className="text-sm font-medium">{t("squads.editor.readers.title")}</legend>
          <p className="text-xs text-muted-foreground">{t("squads.editor.readers.help")}</p>
          <div role="radiogroup" aria-label={t("squads.editor.readers.title")} className="flex flex-wrap gap-x-4">
            <RadioRow name={`${name}-readers`} value="auto" current={lineup.readers.mode} label={t("squads.editor.readers.byNumber")} disabled={readOnly} onChange={() => set({ readers: { mode: "auto", count: Math.max(0, readers) } })} />
            <RadioRow name={`${name}-readers`} value="chosen" current={lineup.readers.mode} label={t("squads.editor.readers.byName")} disabled={readOnly} onChange={() => set({ readers: { mode: "chosen", personas: lineup.readers.mode === "chosen" ? lineup.readers.personas : enabledReaders.slice(0, readers).map((reader) => reader.slug) } })} />
          </div>
          {lineup.readers.mode === "auto" ? (
            <Field label={t("squads.editor.readers.count")} hint={t("squads.editor.readers.countHelp")} problems={at("readers")} className="max-w-xs">
              {(props) => <input {...props} type="number" inputMode="numeric" min={0} max={40} step={1} className={FIELD} disabled={readOnly} value={lineup.readers.mode === "auto" ? lineup.readers.count : 0} onChange={(event) => set({ readers: { mode: "auto", count: asNumber(event.target.value) ?? 0 } })} />}
            </Field>
          ) : (
            <MemberPicker
              legend={t("squads.editor.readers.byName")}
              list={roster.readers.map((reader) => ({ id: reader.slug, name: reader.name, enabled: reader.enabled }))}
              chosen={lineup.readers.personas}
              page={`${root}/simulated-readers`}
              pageLabel={t("squads.editor.readers.title")}
              problems={at("readers")}
              readOnly={readOnly}
              onChange={(ids) => set({ readers: { mode: "chosen", personas: ids } })}
            />
          )}
        </fieldset>
      </Section>

      <Section title={t("squads.editor.rounds.title")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("squads.editor.rounds.count")} problems={at("round.count")}>
            {(props) => (
              <select {...props} className={FIELD} disabled={readOnly} value={lineup.round.count} onChange={(event) => set({ round: { count: Number(event.target.value), readerRounds: Math.min(lineup.round.readerRounds, Number(event.target.value)) } })}>
                {Array.from({ length: 10 }, (_unused, index) => index + 1).map((count) => <option key={count} value={count}>{count}</option>)}
              </select>
            )}
          </Field>
          <Field label={t("squads.editor.rounds.readerRounds")} problems={at("round.readerRounds")}>
            {(props) => (
              <select {...props} className={FIELD} disabled={readOnly} value={lineup.round.readerRounds} onChange={(event) => set({ round: { readerRounds: Number(event.target.value) } })}>
                {Array.from({ length: lineup.round.count + 1 }, (_unused, index) => index).map((count) => <option key={count} value={count}>{count}</option>)}
              </select>
            )}
          </Field>
        </div>
        <div role="radiogroup" aria-label={t("squads.editor.rounds.mode")}>
          <RadioRow name={`${name}-mode`} value="up-to" current={lineup.round.mode} label={t("squads.editor.rounds.upTo")} disabled={readOnly} onChange={() => set({ round: { mode: "up-to" } })} />
          <RadioRow name={`${name}-mode`} value="exact" current={lineup.round.mode} label={t("squads.editor.rounds.exact")} disabled={readOnly} onChange={() => set({ round: { mode: "exact" } })} />
        </div>
      </Section>

      <Section title={t("squads.editor.passesAt.title")}>
        <Field label={t("squads.editor.passesAt.director")} problems={at("round.target.director")} className="max-w-xs">
          {(props) => <input {...props} type="number" inputMode="decimal" min={1} max={10} step={0.1} className={FIELD} disabled={readOnly} value={lineup.round.target.director} onChange={(event) => set({ round: { target: { director: asNumber(event.target.value) ?? 0 } } })} />}
        </Field>
        <CheckField label={t("squads.editor.passesAt.readersOn")} checked={Boolean(gate)} disabled={readOnly} onChange={(on) => set({ round: { target: { readers: on ? { average: 9, minVotes: Math.max(1, Math.min(3, readers || 1)) } : undefined } } })} />
        {gate ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("squads.editor.passesAt.readers")} problems={at("round.target.readers.average")}>
              {(props) => <input {...props} type="number" inputMode="decimal" min={1} max={10} step={0.1} className={FIELD} disabled={readOnly} value={gate.average} onChange={(event) => set({ round: { target: { readers: { ...gate, average: asNumber(event.target.value) ?? 0 } } } })} />}
            </Field>
            <Field label={t("squads.editor.passesAt.minVotes")} problems={at("round.target.readers.minVotes")}>
              {(props) => <input {...props} type="number" inputMode="numeric" min={1} max={40} step={1} className={FIELD} disabled={readOnly} value={gate.minVotes} onChange={(event) => set({ round: { target: { readers: { ...gate, minVotes: asNumber(event.target.value) ?? 0 } } } })} />}
            </Field>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground" data-squad-no-gate="">{readers === 0 ? t("squads.editor.passesAt.noReaders") : t("squads.editor.passesAt.noGate")}</p>
        )}
        <Problems id={`${name}-gate-problems`} problems={at("round.target.readers").filter((problem) => problem.path === `${kind}.round.target.readers`)} />
      </Section>

      {validating && (
        <Section title={t("squads.editor.decides.title")}>
          <div role="radiogroup" aria-label={t("squads.editor.decides.title")}>
            <RadioRow name={`${name}-decider`} value="director" current={lineup.decider ?? "director"} label={t("squads.editor.decides.director")} disabled={readOnly} onChange={() => set({ decider: "director" })} />
            <RadioRow name={`${name}-decider`} value="author" current={lineup.decider ?? "director"} label={t("squads.editor.decides.author")} disabled={readOnly} onChange={() => set({ decider: "author" })} />
          </div>
          <Problems id={`${name}-decider-problems`} problems={at("readers").filter((problem) => problem.code === "director-only").concat(at("decider"))} />
          <div role="radiogroup" aria-label={t("squads.editor.shortfall.title")} className="pt-1">
            <p className="text-sm font-medium">{t("squads.editor.shortfall.title")}</p>
            <RadioRow name={`${name}-shortfall`} value="stop" current={lineup.onShortfall ?? "stop"} label={t("squads.editor.shortfall.stop")} disabled={readOnly} onChange={() => set({ onShortfall: "stop" })} />
            <RadioRow name={`${name}-shortfall`} value="accept-best" current={lineup.onShortfall ?? "stop"} label={t("squads.editor.shortfall.accept-best")} disabled={readOnly} onChange={() => set({ onShortfall: "accept-best" })} />
          </div>
        </Section>
      )}

      <div className="min-w-0">
        <Disclosure variant="inline" level={3} title={t("squads.editor.advanced.title")} data={{ "data-squad-advanced": kind }}>
          <CheckField label={t("squads.editor.advanced.guardianDialogue")} checked={lineup.guardianDialogue} disabled={readOnly} onChange={(on) => set({ guardianDialogue: on })} />
          <CheckField label={t("squads.editor.advanced.researcher")} checked={lineup.researcher} disabled={readOnly} onChange={(on) => set({ researcher: on })} />
          <fieldset className="min-w-0 space-y-2">
            <legend className="text-sm font-medium">{t("squads.editor.advanced.criteria")}</legend>
            <p className="text-xs text-muted-foreground">{t("squads.editor.advanced.criteriaHelp")}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {criteria.map((criterion) => (
                <Field key={criterion} label={t("squads.editor.advanced.criterion", { name: t(`squads.editor.criteria.${criterion}`, { defaultValue: criterion }) })} problems={at(`round.target.criteria.${criterion}`)}>
                  {(props) => (
                    <input
                      {...props}
                      type="number" inputMode="decimal" min={1} max={10} step={0.1} className={FIELD} disabled={readOnly}
                      value={lineup.round.target.criteria?.[criterion] ?? ""}
                      onChange={(event) => {
                        const value = asNumber(event.target.value);
                        const next = { ...(lineup.round.target.criteria ?? {}) };
                        if (value === undefined) delete next[criterion];
                        else next[criterion] = value;
                        set({ round: { target: { criteria: Object.keys(next).length ? next : undefined } } });
                      }}
                    />
                  )}
                </Field>
              ))}
            </div>
          </fieldset>
          <fieldset className="min-w-0 space-y-2">
            <legend className="text-sm font-medium">{t("squads.editor.advanced.limits")}</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={t("squads.editor.advanced.maxCalls")} hint={t("squads.editor.advanced.any")}>
                {(props) => <input {...props} type="number" inputMode="numeric" min={1} step={1} className={FIELD} disabled={readOnly} value={lineup.limits.maxCalls ?? ""} onChange={(event) => set({ limits: withLimit(lineup, "maxCalls", asNumber(event.target.value)) })} />}
              </Field>
              <Field label={t("squads.editor.advanced.maxCost")} hint={t("squads.editor.advanced.any")}>
                {(props) => <input {...props} type="number" inputMode="decimal" min={0} step={0.1} className={FIELD} disabled={readOnly} value={lineup.limits.maxCost ?? ""} onChange={(event) => set({ limits: withLimit(lineup, "maxCost", asNumber(event.target.value)) })} />}
              </Field>
              <Field label={t("squads.editor.advanced.maxMinutes")} hint={t("squads.editor.advanced.any")}>
                {(props) => <input {...props} type="number" inputMode="numeric" min={1} step={1} className={FIELD} disabled={readOnly} value={lineup.limits.maxMinutes ?? ""} onChange={(event) => set({ limits: withLimit(lineup, "maxMinutes", asNumber(event.target.value)) })} />}
              </Field>
            </div>
          </fieldset>
          <Field label={t("squads.editor.advanced.objective")} hint={t("squads.editor.advanced.objectiveHelp")}>
            {(props) => <Textarea {...props} rows={3} disabled={readOnly} className={cn("min-h-20 text-sm")} value={lineup.objective ?? ""} onChange={(event) => set({ objective: event.target.value || undefined })} />}
          </Field>
        </Disclosure>
      </div>
    </div>
  );
}

function withLimit(lineup: SquadLineup, key: "maxCalls" | "maxCost" | "maxMinutes", value: number | undefined): SquadLineup["limits"] {
  const limits = { ...lineup.limits };
  if (value === undefined) delete limits[key];
  else limits[key] = value;
  return limits;
}
