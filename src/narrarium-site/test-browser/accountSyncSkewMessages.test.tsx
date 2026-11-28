import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// This device runs 0.151.0; the copy on the service was written by 0.152.0.
vi.mock("@/config/version", () => ({ APP_VERSION: "0.151.0" }));
vi.mock("@/account/accountSync", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/account/accountSync")>()), syncOneAccountReplica: vi.fn(async () => undefined) }));

import i18n from "@/i18n";
import "@/i18n/accountSyncStatus";
import { ConnectionCard, type ConnectionCardProps } from "@/components/account/ConnectionCard";
import { RepairReplicaDialog } from "@/components/account/RepairReplicaDialog";
import { SyncStatusIndicator } from "@/components/layout/SyncStatusIndicator";
import { useConnectionStore } from "@/account/connectionStore";
import type { LocalSyncConfiguration } from "@/account/types";

const RAW_MISMATCH = "GitHub account data hash does not match its manifest.";
const RAW_NEWER = "The account data on github were written by Narrarium 0.152.0, newer than this app (0.151.0).";

const TEXTS = {
  en: {
    newerTitle: "GitHub has data from a newer version of Narrarium",
    versions: "The copy on GitHub was saved by Narrarium 0.152.0; this device runs Narrarium 0.151.0.",
    why: /neither takes that copy nor writes over it until you update the app here/,
    howTo: /close every Narrarium tab and open Narrarium again/,
    updateNeeded: "Not synced: the data on GitHub come from a newer version of Narrarium.",
    checkNow: "Check now", tryAgain: "Try again",
    damagedTitle: "The copy on GitHub is damaged",
    damagedBody: /does not match the checksum saved with it/,
    syncAgain: "Sync again", syncAgainHint: /Reads the copy on GitHub again/,
    repair: "Repair from this device…", repairHint: /Replaces the copy on GitHub with the data of this device, after you confirm/,
    details: "Technical details",
    confirmTitle: "Replace the copy on GitHub?", confirmBody: /replaced with the account data of this device/, confirmGitHub: /stays in the history of the narrarium.settings repository/,
    confirm: "Replace with this device's data", cancel: "Cancel",
    popoverNewer: "A newer version of Narrarium saved the data on GitHub: update the app to sync them.",
    popoverDamaged: "The copy on GitHub does not match its checksum: nothing was taken from it.",
  },
  it: {
    newerTitle: "GitHub ha dati di una versione più recente di Narrarium",
    versions: "La copia su GitHub è stata salvata da Narrarium 0.152.0; questo dispositivo usa Narrarium 0.151.0.",
    why: /non prende quella copia e non la sovrascrive finché non aggiorni l'app qui/,
    howTo: /chiudi tutte le schede di Narrarium e apri di nuovo Narrarium/,
    updateNeeded: "Non sincronizzato: i dati su GitHub vengono da una versione più recente di Narrarium.",
    checkNow: "Controlla ora", tryAgain: "Riprova",
    damagedTitle: "La copia su GitHub è danneggiata",
    damagedBody: /non corrisponde al codice di controllo salvato con essa/,
    syncAgain: "Sincronizza di nuovo", syncAgainHint: /Rilegge la copia su GitHub/,
    repair: "Ripara da questo dispositivo…", repairHint: /Sostituisce la copia su GitHub con i dati di questo dispositivo, dopo che hai confermato/,
    details: "Dettagli tecnici",
    confirmTitle: "Sostituire la copia su GitHub?", confirmBody: /sostituita con i dati dell'account di questo dispositivo/, confirmGitHub: /resta nella cronologia del repository narrarium.settings/,
    confirm: "Sostituisci con i dati di questo dispositivo", cancel: "Annulla",
    popoverNewer: "Una versione più recente di Narrarium ha salvato i dati su GitHub: aggiorna l'app per sincronizzarli.",
    popoverDamaged: "La copia su GitHub non corrisponde al suo codice di controllo: non è stato preso nulla.",
  },
} as const;

const card = (overrides: Partial<ConnectionCardProps> = {}): ConnectionCardProps => ({
  title: "GitHub", icon: null, connected: true, enabled: true, status: "error", busy: false, autoMode: "inherit", autoSyncAll: true,
  onConnect: vi.fn(), onSync: vi.fn(), onRepair: vi.fn(), onDisconnect: vi.fn(), onDelete: vi.fn(), onToggle: vi.fn(), onFollowGeneral: vi.fn(), ...overrides,
});

afterEach(async () => { cleanup(); await i18n.changeLanguage("en"); });

describe.each(["en", "it"] as const)("account data that cannot be synced, said in %s", (language) => {
  const text = TEXTS[language];
  beforeEach(async () => { await i18n.changeLanguage(language); });

  it("a copy from a newer version: which versions, why nothing is synced, and how to update; no «Try again»", () => {
    render(<ConnectionCard {...card({ errorKind: "newer-version", writerVersion: "0.152.0", errorMessage: RAW_NEWER })} />);
    const panel = screen.getByTestId("newer-version");
    expect(within(panel).getByRole("heading", { name: text.newerTitle })).toBeInTheDocument();
    expect(panel).toHaveTextContent(text.versions);
    expect(within(panel).getByText(text.why)).toBeInTheDocument();
    expect(within(panel).getByText(text.howTo)).toBeInTheDocument();
    expect(screen.getByTestId("sync-state")).toHaveTextContent(text.updateNeeded);
    expect(screen.queryByRole("button", { name: text.tryAgain })).toBeNull();
    expect(screen.getByRole("button", { name: text.checkNow })).toBeInTheDocument();
    expect(screen.queryByText(RAW_NEWER), "no English error for an Italian author").toBeNull();
  });

  it("a damaged copy: what happened, «Sync again» and «Repair from this device…» with what each does, the message as a detail", () => {
    const props = card({ errorKind: "hash-mismatch", errorMessage: RAW_MISMATCH });
    render(<ConnectionCard {...props} />);
    const panel = screen.getByTestId("damaged-copy");
    expect(within(panel).getByRole("heading", { name: text.damagedTitle })).toBeInTheDocument();
    expect(within(panel).getByText(text.damagedBody)).toBeInTheDocument();
    const again = within(panel).getByRole("button", { name: text.syncAgain });
    expect(again).toHaveAccessibleDescription(text.syncAgainHint);
    const repair = within(panel).getByRole("button", { name: text.repair });
    expect(repair).toHaveAccessibleDescription(text.repairHint);
    fireEvent.click(again);
    expect(props.onSync).toHaveBeenCalledTimes(1);
    fireEvent.click(repair);
    expect(props.onRepair).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: text.tryAgain })).toBeNull();
    expect(screen.queryByRole("button", { name: text.checkNow })).toBeNull();
    const details = within(panel).getByText(text.details).closest("details")!;
    expect(details).not.toHaveAttribute("open");
    expect(within(details).getByText(RAW_MISMATCH)).toBeInTheDocument();
  });

  it("asks before the damaged copy is replaced, and replaces nothing when the question is closed", () => {
    const onConfirm = vi.fn(async () => undefined);
    const onClose = vi.fn();
    render(<RepairReplicaDialog backend="github" onConfirm={onConfirm} onClose={onClose} />);
    const dialog = screen.getByRole("dialog", { name: text.confirmTitle });
    expect(dialog).toHaveAccessibleDescription(text.confirmBody);
    expect(within(dialog).getByText(text.confirmGitHub)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: text.cancel }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: text.confirm }));
    expect(onConfirm).toHaveBeenCalledWith("github");
  });

  it("the sync menu of the header says it in words, without the English message", async () => {
    act(() => {
      useConnectionStore.setState({ hydrated: true, configuration: { github: { backend: "github", method: "github-pat", credentialKind: "pat", rememberMe: true, accountSyncEnabled: true, repositoryName: "narrarium.settings", replica: { enabled: true, status: "error", errorKind: "newer-version", writerVersion: "0.152.0", lastErrorMessage: RAW_NEWER } } } as LocalSyncConfiguration });
    });
    const { unmount } = render(<MemoryRouter><SyncStatusIndicator /></MemoryRouter>);
    fireEvent.pointerDown(screen.getByRole("button", { name: /^(Sync status|Stato della sincronizzazione):/ }), { button: 0, ctrlKey: false });
    const github = within(await screen.findByRole("group", { name: "GitHub" }));
    expect(github.getByText(text.popoverNewer)).toBeInTheDocument();
    expect(github.queryByText(RAW_NEWER)).toBeNull();
    unmount();

    act(() => {
      useConnectionStore.setState({ hydrated: true, configuration: { github: { backend: "github", method: "github-pat", credentialKind: "pat", rememberMe: true, accountSyncEnabled: true, repositoryName: "narrarium.settings", replica: { enabled: true, status: "error", errorKind: "hash-mismatch", lastErrorMessage: RAW_MISMATCH } } } as LocalSyncConfiguration });
    });
    render(<MemoryRouter><SyncStatusIndicator /></MemoryRouter>);
    fireEvent.pointerDown(screen.getByRole("button", { name: /^(Sync status|Stato della sincronizzazione):/ }), { button: 0, ctrlKey: false });
    const damaged = within(await screen.findByRole("group", { name: "GitHub" }));
    expect(damaged.getByText(text.popoverDamaged)).toBeInTheDocument();
    expect(damaged.queryByText(RAW_MISMATCH)).toBeNull();
  });
});
