import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookMarked, Clock, Eye, Library } from "lucide-react";
import { READER_HOLDER } from "narrarium-engine";
import "@/i18n/network";
import { SelectField, useCapped } from "@/components/network/networkParts";
import { placeLabel, refLabel, type NetworkData } from "@/network/networkModel";
import { knowledgeTimeline, secretReveals, storyTimeline, type KnowledgeChange } from "@/network/networkInsights";

/**
 * The timelines of the network: what the reader, or a character, knows of the story step by step in reading order (`knowledgeAt`), when each secret is
 * revealed, the events in the order of the story's own time with the causes the files record, and the order of the volumes of the saga.
 */
export function NetworkTimelines({ data, language }: { data: NetworkData; language: string }) {
  const { t } = useTranslation();
  const id = useId();
  const [who, setWho] = useState<string>(READER_HOLDER);
  const characters = useMemo(
    () => data.sources.canon.filter((entry) => entry.kind === "character").map((entry) => ({ ref: `character:${entry.slug}`, name: entry.name })).sort((left, right) => left.name.localeCompare(right.name, language)),
    [data, language],
  );
  const steps = useMemo(() => knowledgeTimeline(data, who), [data, who]);
  const reveals = useMemo(() => secretReveals(data), [data]);
  const story = useMemo(() => storyTimeline(data), [data]);
  const own = data.sources.uidIndex.bookUid;
  const knowledgeId = `${id}-knowledge`;
  const cappedSteps = useCapped(steps, 30);
  const cappedEvents = useCapped(story.events, 50);
  const cappedReveals = useCapped(reveals, 50);

  const change = (entry: KnowledgeChange) => {
    const state = t(`network.knowledgeStates.${entry.state}`, { defaultValue: entry.state });
    const text = t(entry.ended ? "network.timelines.ended" : "network.timelines.entry", { state, statement: entry.statement });
    const truth = entry.truth === undefined ? "" : entry.truth === "unknown" ? t("network.timelines.truthUnknown") : entry.truth ? t("network.timelines.truthTrue") : t("network.timelines.truthFalse");
    return (
      <li key={`${entry.proposition}|${entry.state}|${entry.ended ? "ended" : ""}`} className="break-words">
        {text}
        {entry.belief && <span className="text-muted-foreground"> — {t("network.timelines.belief", { belief: entry.belief })}</span>}
        {truth && <span className="text-muted-foreground"> — {truth}</span>}
      </li>
    );
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <section aria-labelledby={knowledgeId} className="flex min-w-0 flex-col gap-3">
        <h3 id={knowledgeId} className="flex items-center gap-2 text-base font-semibold"><Eye className="h-4 w-4" aria-hidden="true" />{t("network.timelines.knowledge")}</h3>
        <SelectField id={`${id}-holder`} label={t("network.timelines.holder")} value={who} onChange={setWho} className="w-full sm:w-72">
          <option value={READER_HOLDER}>{t("network.timelines.reader")}</option>
          {characters.map((character) => <option key={character.ref} value={character.ref}>{character.name}</option>)}
        </SelectField>
        {steps.length === 0 && <p className="text-sm text-muted-foreground">{t("network.timelines.noKnowledge")}</p>}
        <ol aria-label={t("network.timelines.knowledge")} data-network-knowledge className="flex min-w-0 flex-col gap-2 border-l pl-4">
          {cappedSteps.shown.map((step) => (
            <li key={step.at ?? "start"} data-network-step className="min-w-0 text-sm">
              <p data-network-step-at className="font-medium">{step.at ? placeLabel(t, data, step.at) : t("network.place.start")}</p>
              <ul className="list-disc space-y-0.5 pl-5">{step.changes.map(change)}</ul>
            </li>
          ))}
        </ol>
        {cappedSteps.more}
      </section>

      <section aria-labelledby={`${id}-reveals`} className="flex min-w-0 flex-col gap-2">
        <h3 id={`${id}-reveals`} className="flex items-center gap-2 text-base font-semibold"><BookMarked className="h-4 w-4" aria-hidden="true" />{t("network.timelines.reveals")}</h3>
        {reveals.length === 0 ? <p className="text-sm text-muted-foreground">{t("network.timelines.noSecrets")}</p> : (
          <ol className="list-decimal space-y-0.5 pl-5 text-sm">
            {cappedReveals.shown.map((secret) => <li key={secret.slug} className="break-words">{secret.reveal ? t("network.timelines.revealAt", { title: secret.title, place: placeLabel(t, data, secret.reveal) }) : t("network.timelines.notRevealed", { title: secret.title })}</li>)}
          </ol>
        )}
        {cappedReveals.more}
      </section>

      <section aria-labelledby={`${id}-story`} className="flex min-w-0 flex-col gap-2">
        <h3 id={`${id}-story`} className="flex items-center gap-2 text-base font-semibold"><Clock className="h-4 w-4" aria-hidden="true" />{t("network.timelines.story")}</h3>
        <p className="max-w-3xl text-xs text-muted-foreground">{t("network.timelines.storyIntro")}</p>
        {story.events.length === 0 ? <p className="text-sm text-muted-foreground">{t("network.timelines.noEvents")}</p> : (
          <ol className="flex min-w-0 flex-col gap-2 border-l pl-4">
            {cappedEvents.shown.map((event) => (
              <li key={event.ref} className="min-w-0 text-sm">
                <p className="font-medium">{event.title} <span className="font-normal text-muted-foreground">· {event.date ?? t("network.timelines.undated")}</span></p>
                {event.links.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-5">
                    {event.links.map((link) => (
                      <li key={link.id} className="break-words">
                        {t("network.timelines.link", { cause: refLabel(t, data, link.cause), kind: t(`network.causalKinds.${link.kind}`), effect: refLabel(t, data, link.effect) })}
                        {link.necessary && <span className="text-muted-foreground"> — {t("network.timelines.necessary")}</span>}
                        {link.worldRule && <span className="text-muted-foreground"> — {t("network.timelines.worldRule", { rule: link.worldRule })}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        )}
        {cappedEvents.more}
        {story.other.length > 0 && (
          <>
            <h4 className="text-sm font-medium">{t("network.timelines.otherCauses")}</h4>
            <ul className="list-disc space-y-0.5 pl-5 text-sm">
              {story.other.map((link) => <li key={link.id} className="break-words">{t("network.timelines.link", { cause: refLabel(t, data, link.cause), kind: t(`network.causalKinds.${link.kind}`), effect: refLabel(t, data, link.effect) })}</li>)}
            </ul>
          </>
        )}
      </section>

      {data.volumes.length > 1 && (
        <section aria-labelledby={`${id}-volumes`} className="flex min-w-0 flex-col gap-2">
          <h3 id={`${id}-volumes`} className="flex items-center gap-2 text-base font-semibold"><Library className="h-4 w-4" aria-hidden="true" />{t("network.timelines.volumes")}</h3>
          <ol className="list-decimal space-y-0.5 pl-5 text-sm">
            {data.volumes.map((volume) => <li key={volume.uid} className="break-words">{volume.title}{volume.uid === own ? ` · ${t("network.timelines.thisBook")}` : ""}</li>)}
          </ol>
        </section>
      )}
    </div>
  );
}
