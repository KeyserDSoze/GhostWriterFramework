import { useId, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Library, Loader2 } from "lucide-react";
import "@/i18n/saga";
import "@/i18n/project";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useSettings } from "@/drive/useSettings";
import { useSettingsStore } from "@/store/settingsStore";
import { sagaPageHref } from "@/saga/sagaCatalog";
import { libraryProjects } from "@/project/projectCatalog";

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The creation of a saga (the page that adds a book, with `?kind=saga`): its title, its language and its description. A saga lives in a project: a new one
 * (kept on this device like a local book, and published to GitHub later as a book is) or the project of `?project=<id>`, where the saga is added in one commit.
 * Its page opens once it is created.
 */
export function NewSagaForm() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { save } = useSettings();
  const interfaceLanguage = useSettingsStore((state) => state.settings.ui.language);
  const id = useId();
  const [searchParams] = useSearchParams();
  const target = libraryProjects(useSettingsStore((state) => state.settings.books)).find((project) => project.projectId === searchParams.get("project"));
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [language, setLanguage] = useState<string>(() => (i18n.resolvedLanguage?.split("-")[0] ?? interfaceLanguage ?? "en") === "it" ? "it" : "en");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      // The operations of the sagas (and the engine's manifest) load when a saga is created, not with the page.
      if (target) {
        const { addSagaToProject, browserProjectPorts } = await import("@/project/projectActions");
        const outcome = await addSagaToProject(browserProjectPorts({ save }), target.owner, { title, description });
        if (outcome.status !== "done") {
          setError(t("saga.create.failed", { reason: outcome.status === "refused" ? (outcome.reason === "working-copy-missing" ? t("project.page.noWorkingCopy") : outcome.detail ?? outcome.reason) : outcome.status === "failed" ? outcome.detail : t("project.page.result.conflict") }));
          setBusy(false);
          return;
        }
        navigate(sagaPageHref(outcome.entries[0].id));
        return;
      }
      const { browserSagaPorts, createSagaProject } = await import("@/saga/sagaActions");
      const { entry } = await createSagaProject(browserSagaPorts({ save }), { title, language, description });
      navigate(sagaPageHref(entry.id));
    } catch (cause) {
      setError(t("saga.create.failed", { reason: reasonOf(cause) }));
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("saga.create.title")}</h1>
        <p className="text-muted-foreground">{t("saga.create.subtitle")}</p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Library className="h-5 w-5" aria-hidden="true" />{t("saga.create.card")}</CardTitle>
          <CardDescription>{target ? t("project.newSaga.inProject", { project: target.title }) : t("saga.create.storage")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            <div className="grid gap-2 sm:max-w-md">
              <Label htmlFor={`${id}-title`}>{t("saga.create.name")}</Label>
              <Input id={`${id}-title`} className="[@media(pointer:coarse)]:h-11" value={title} placeholder={t("saga.create.namePlaceholder")} required onChange={(event) => setTitle(event.target.value)} />
            </div>
            {!target && <div className="grid gap-2 sm:max-w-xs">
              <Label htmlFor={`${id}-language`}>{t("saga.create.language")}</Label>
              <Select value={language} onValueChange={setLanguage}>
                <SelectTrigger id={`${id}-language`} className="[@media(pointer:coarse)]:h-11"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="en">{t("saga.create.languages.en")}</SelectItem>
                  <SelectItem value="it">{t("saga.create.languages.it")}</SelectItem>
                </SelectContent>
              </Select>
            </div>}
            <div className="grid gap-2">
              <Label htmlFor={`${id}-description`}>{t("saga.create.description")}</Label>
              <Textarea id={`${id}-description`} rows={4} value={description} placeholder={t("saga.create.descriptionPlaceholder")} onChange={(event) => setDescription(event.target.value)} />
            </div>
            {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
            <Button type="submit" className="w-full sm:w-fit [@media(pointer:coarse)]:h-11" disabled={busy || !title.trim()}>
              {busy ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Library aria-hidden="true" />}
              {busy ? t("saga.create.creating") : t("saga.create.submit")}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
