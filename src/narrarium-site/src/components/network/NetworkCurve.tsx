import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Info } from "lucide-react";
import type { CurvePerception, CurvePerceived } from "narrarium-engine";
import "@/i18n/network";
import { SelectField, WindowControl } from "@/components/network/networkParts";
import { formatNumber, placeLabel, type NetworkData } from "@/network/networkModel";
import { curveModel } from "@/network/networkInsights";

const TABLE_ROWS = 30;
const WIDTH = 600;
const HEIGHT = 200;
const PAD = 16;

type Source = "planned" | "simulated" | "real";
const DASH: Record<Source, string | undefined> = { planned: undefined, simulated: "6 4", real: "1.5 4" };

/**
 * The emotional curve of the book, chapter by chapter: what is planned (the Synopsis) apart from what simulated and real readers perceived, each value
 * with where it comes from. Always indicative — a plan and impressions on a scale from 1 to 10 — never a measurement. The lines differ by their dash and
 * their marks, not only by colour, and the table says every value in words.
 */
export function NetworkCurve({ data, language, perceived }: { data: NetworkData; language: string; perceived: readonly CurvePerception[] }) {
  const { t } = useTranslation();
  const id = useId();
  const model = useMemo(() => curveModel(data, perceived), [data, perceived]);
  const [asked, setAsked] = useState("tension");
  const [start, setStart] = useState(0);
  const axis = model.axes.includes(asked) ? asked : model.axes[0] ?? "tension";
  const axisLabel = (name: string) => t(`network.curve.axes.${name}`, { defaultValue: name });
  const chapters = model.series.chapters;

  const valueOf = (source: Source, point: (typeof chapters)[number]): number | undefined => {
    const values = source === "planned" ? point.planned : source === "simulated" ? point.perceivedSimulated?.values : point.perceivedReal?.values;
    const value = values?.[axis];
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
  };
  const x = (index: number) => PAD + (chapters.length > 1 ? (index * (WIDTH - 2 * PAD)) / (chapters.length - 1) : (WIDTH - 2 * PAD) / 2);
  const y = (value: number) => HEIGHT - PAD - ((Math.min(10, Math.max(1, value)) - 1) / 9) * (HEIGHT - 2 * PAD);
  const segments = (source: Source) => {
    const runs: Array<Array<[number, number]>> = [];
    let run: Array<[number, number]> = [];
    chapters.forEach((point, index) => {
      const value = valueOf(source, point);
      if (value === undefined) {
        if (run.length) runs.push(run);
        run = [];
      } else run.push([x(index), y(value)]);
    });
    if (run.length) runs.push(run);
    return runs;
  };

  const intro = (
    <p className="flex max-w-3xl items-start gap-2 rounded-md border bg-muted p-2 text-sm" data-network-indicative>
      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{t("network.curve.indicative")}</span>
    </p>
  );
  if (!chapters.length) {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        {intro}
        <p className="text-sm text-muted-foreground">{t("network.curve.none")}</p>
      </div>
    );
  }

  const end = Math.min(chapters.length, start + TABLE_ROWS);
  const perceivedText = (perceivedValue: CurvePerceived | undefined) =>
    perceivedValue ? t("network.curve.fromReaders", { number: perceivedValue.count, readers: perceivedValue.readers.join(", ") }) : "";
  const cell = (value: number | undefined, source: string) => (
    <td className="border-t p-2 align-top">
      {value === undefined ? <span className="text-muted-foreground">{t("network.curve.noValue")}</span> : (
        <>
          <span className="block font-medium">{t("network.curve.value", { value: formatNumber(value, language) })}</span>
          {source && <span className="block break-words text-xs text-muted-foreground">{source}</span>}
        </>
      )}
    </td>
  );

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h3 className="text-base font-semibold">{t("network.curve.title")}</h3>
      {intro}
      <SelectField id={`${id}-axis`} label={t("network.curve.axis")} value={axis} onChange={setAsked} className="w-full sm:w-60">
        {model.axes.map((name) => <option key={name} value={name}>{axisLabel(name)}</option>)}
      </SelectField>
      <div className="max-w-full overflow-x-auto">
        <svg role="img" aria-label={t("network.curve.chart", { axis: axisLabel(axis), chapters: chapters.length })} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-auto w-full max-w-3xl rounded-md border">
          {[1, 5.5, 10].map((value) => <line key={value} x1={PAD} x2={WIDTH - PAD} y1={y(value)} y2={y(value)} className="stroke-muted-foreground/30" strokeWidth={1} />)}
          {(["planned", "simulated", "real"] as const).map((source) => (
            <g key={source} data-network-curve={source} className={source === "planned" ? "text-primary" : source === "simulated" ? "text-foreground" : "text-muted-foreground"}>
              {segments(source).map((run, index) => (
                <polyline key={index} points={run.map(([px, py]) => `${px},${py}`).join(" ")} fill="none" stroke="currentColor" strokeWidth={2} strokeDasharray={DASH[source]} />
              ))}
              {chapters.map((point, index) => {
                const value = valueOf(source, point);
                if (value === undefined) return null;
                const px = x(index);
                const py = y(value);
                if (source === "planned") return <circle key={point.chapter} cx={px} cy={py} r={4} fill="currentColor" />;
                if (source === "simulated") return <rect key={point.chapter} x={px - 4} y={py - 4} width={8} height={8} fill="currentColor" />;
                return <polygon key={point.chapter} points={`${px},${py - 5} ${px - 5},${py + 4} ${px + 5},${py + 4}`} fill="currentColor" />;
              })}
            </g>
          ))}
        </svg>
      </div>
      <div className="text-xs">
        <p className="font-medium">{t("network.curve.legend")}</p>
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          <li>{t("network.curve.planned")}: {t("network.curve.linePlanned")}</li>
          <li>{t("network.curve.simulated")}: {t("network.curve.lineSimulated")}</li>
          <li>{t("network.curve.real")}: {t("network.curve.lineReal")}</li>
        </ul>
      </div>
      {chapters.length > TABLE_ROWS && (
        <WindowControl
          text={t("network.matrix.rows", { from: start + 1, to: end, total: chapters.length })}
          previousLabel={t("network.matrix.previousRows")}
          nextLabel={t("network.matrix.nextRows")}
          canPrevious={start > 0}
          canNext={end < chapters.length}
          onPrevious={() => setStart(Math.max(0, start - TABLE_ROWS))}
          onNext={() => setStart(start + TABLE_ROWS)}
        />
      )}
      <div className="max-w-full overflow-x-auto rounded-md border">
        <table aria-label={t("network.curve.title")} className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th scope="col" className="p-2 text-left text-xs font-medium">{t("network.matrix.chapterColumn")}</th>
              <th scope="col" className="p-2 text-left text-xs font-medium">{t("network.curve.planned")}</th>
              <th scope="col" className="p-2 text-left text-xs font-medium">{t("network.curve.simulated")}</th>
              <th scope="col" className="p-2 text-left text-xs font-medium">{t("network.curve.real")}</th>
            </tr>
          </thead>
          <tbody>
            {chapters.slice(start, end).map((point) => {
              const from = model.plannedFrom.get(point.chapter);
              return (
                <tr key={point.chapter} data-network-curve-row>
                  <th scope="row" className="border-t p-2 text-left align-top font-medium">{placeLabel(t, data, point.chapter)}</th>
                  {cell(valueOf("planned", point), from ? t("network.curve.fromEntry", { path: from }) : "")}
                  {cell(valueOf("simulated", point), perceivedText(point.perceivedSimulated))}
                  {cell(valueOf("real", point), perceivedText(point.perceivedReal))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
