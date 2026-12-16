import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ toast: vi.fn(), reconnectServer: vi.fn(), onSave: vi.fn(async () => undefined) }));

vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => ({ reconnectServer: mocks.reconnectServer }) }));

import { MIN_SERVER_VERSION, NarrariumServerClient, ServerRequestError, type ServerInfo } from "narrarium-engine";
import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { PersonalServerSettingsBody } from "@/components/settings/PersonalServerSettingsBody";
import { forgetServerVerification } from "@/autopilot/serverIdentity";
import { useAutopilotStore, type ServerConnectionState } from "@/autopilot/store";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type AIIntegration, type PersonalServerSettings } from "@/types/settings";
import { createFakeIdentity, createFakeNetwork, type FakeIdentity, type FakeServer } from "./helpers/fakePersonalServer";

const ORIGIN = "http://127.0.0.1:24242";
const TOKEN = "nrs_shared_client_token";
const AI = { id: "ai-1", name: "Primary", provider: "openai", endpoint: "https://api.openai.com/v1", apiKey: "sk-super-secret-api-key", chatModels: [{ id: "m1", name: "gpt-4o", capabilities: ["default"] }] } as AIIntegration;
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;

let identity: FakeIdentity;

function connection(patch: Partial<PersonalServerSettings> = {}): PersonalServerSettings {
  return { url: ORIGIN, token: TOKEN, serverId: identity.serverId, fingerprint: identity.fingerprint, clientLabel: "Test device", ...patch };
}

function serverState(info: Partial<ServerInfo> | null = {}, patch: Partial<ServerConnectionState> = {}): ServerConnectionState {
  return {
    status: "online",
    info: info === null ? null : { name: "narrarium-server", apiVersion: 1, serverVersion: "0.1.0", engineVersion: "0.1.1", serverId: identity.serverId, label: "Home", git: true, features: [], ...info } as ServerInfo,
    message: null,
    books: [],
    updates: null,
    connection: connection(),
    ...patch,
  };
}

function open(personalServer: PersonalServerSettings | undefined, server: ServerConnectionState | null = serverState()) {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, aiIntegrations: [AI], personalServer } });
  useAutopilotStore.setState({ server: server ?? { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
}

function Harness() {
  const settings = useSettingsStore((state) => state.settings);
  const patchSettings = useSettingsStore((state) => state.patchSettings);
  return <PersonalServerSettingsBody settings={settings} patchSettings={patchSettings} onSave={mocks.onSave} />;
}

const urlField = () => screen.getByLabelText(t("personalServer.url")) as HTMLInputElement;
const button = (key: string) => screen.getByRole("button", { name: t(key) }) as HTMLButtonElement;

function network(server: Partial<FakeServer> = {}) {
  const fake = createFakeNetwork({ [ORIGIN]: { identity, token: TOKEN, label: "Home server", ...server } });
  vi.stubGlobal("fetch", fake.fetch);
  return fake;
}

function approval() {
  let approve: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => { approve = resolve; });
  return { promise, approve };
}

/** Types the address and the code of a device that is about to pair, and presses Pair. */
async function startPairing() {
  open(undefined, null);
  render(<Harness />);
  act(() => { fireEvent.change(urlField(), { target: { value: ORIGIN } }); });
  fireEvent.change(screen.getByLabelText(t("personalServer.pair.code")), { target: { value: "123456789" } });
  fireEvent.click(button("personalServer.pair.start"));
}

/** The status of the pairing while it goes on: the one thing on the screen that is announced politely. */
const waiting = () => screen.getByRole("status") as HTMLElement;

beforeAll(async () => {
  await loadAutopilotTranslations();
  await i18n.changeLanguage("en");
});

beforeEach(async () => {
  forgetServerVerification();
  identity = await createFakeIdentity();
  mocks.toast.mockReset();
  mocks.reconnectServer.mockReset();
  mocks.onSave.mockClear();
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  useAutopilotStore.setState({ server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
  await i18n.changeLanguage("en");
});

describe("pairing: the code that tells the owner this request is yours", () => {
  it("shows the four digits of the request while the owner has not approved yet", async () => {
    const owner = approval();
    network({ pairing: { requestVerification: "4821", tokenVerification: "0097", approval: owner.promise } });
    await startPairing();

    const status = await waitFor(() => {
      const element = waiting();
      expect(element).toHaveTextContent("4821");
      return element;
    });
    expect(status).toHaveTextContent(t("personalServer.pair.verification"));
    expect(status).toHaveTextContent(t("personalServer.pair.verificationWarning"));
    expect(within(status).getByText("4821")).toBeInTheDocument();
    expect(status, "the digits the token will have are not shown until the owner has approved").not.toHaveTextContent("0097");
    expect(status.getAttribute("role")).toBe("status");

    owner.approve();
    await waitFor(() => expect(useSettingsStore.getState().settings.personalServer?.token).toBe(TOKEN));
  });

  it("reads the digits one by one to a screen reader, who would otherwise hear a number", async () => {
    const owner = approval();
    network({ pairing: { requestVerification: "4821", approval: owner.promise } });
    await startPairing();
    const status = await waitFor(() => { const element = waiting(); expect(element).toHaveTextContent("4821"); return element; });
    expect(within(status).getByText("4 8 2 1")).toHaveClass("sr-only");
    expect(within(status).getByText("4821")).toHaveAttribute("aria-hidden", "true");
    owner.approve();
  });

  it("says it in Italian when the app is", async () => {
    await i18n.changeLanguage("it");
    const owner = approval();
    network({ pairing: { requestVerification: "4821", approval: owner.promise } });
    await startPairing();
    const status = await waitFor(() => { const element = waiting(); expect(element).toHaveTextContent("4821"); return element; });
    expect(status).toHaveTextContent("Controlla che il pannello di amministrazione del server mostri questo codice accanto alla richiesta");
    owner.approve();
  });

  it("refuses an answer without the four digits, which is not the personal server's: nothing is saved, and the author is told the pairing failed", async () => {
    const fake = network({ pairing: { requestVerification: null } });
    await startPairing();
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: t("personalServer.pair.failed"), variant: "destructive" })));
    expect(screen.queryByText(t("personalServer.pair.verification"), { exact: false })).not.toBeInTheDocument();
    expect(useSettingsStore.getState().settings.personalServer?.token ?? "", "nothing was paired").toBe("");
    expect(fake.requests.filter((request) => request.path.endsWith("/result")), "the token is never asked for").toEqual([]);
  });

  it("tells the author which code this device has in the panel once the owner approved", async () => {
    network({ pairing: { requestVerification: "4821", tokenVerification: "0097" } });
    await startPairing();
    await waitFor(() => expect(useSettingsStore.getState().settings.personalServer?.token).toBe(TOKEN));
    expect(mocks.toast).toHaveBeenCalledWith({ title: t("personalServer.pair.done", { label: "Home server" }), description: t("personalServer.pair.doneCode", { code: "0097" }) });
    expect(t("personalServer.pair.doneCode", { code: "0097" })).toContain("0097");
  });

  it("goes away with the pairing, so a code is never left on the screen after cancelling", async () => {
    const owner = approval();
    network({ pairing: { requestVerification: "4821", approval: owner.promise } });
    await startPairing();
    await waitFor(() => expect(waiting()).toHaveTextContent("4821"));
    fireEvent.click(button("personalServer.pair.cancel"));
    await waitFor(() => expect(screen.queryByText("4821")).not.toBeInTheDocument());
    expect(useSettingsStore.getState().settings.personalServer?.token ?? "", "nothing was paired").toBe("");
  });
});

describe("the version of the personal server", () => {
  it("is judged once, against the version this release of Narrarium needs: an older server gets one notice with the way to update it, nothing in these settings is blocked, and the API version says nothing by itself", async () => {
    network();
    for (const apiVersion of [0, 1, 2]) {
      open(connection(), serverState({ apiVersion, serverVersion: "0.0.1" }));
      const view = render(<Harness />);
      const notice = document.querySelector("[data-server-update-required]") as HTMLElement;
      expect(notice, `API version ${apiVersion}`).toHaveTextContent(t("personalServer.updateRequired.text", { version: "0.0.1", required: MIN_SERVER_VERSION }));
      expect(screen.queryByRole("alert"), `API version ${apiVersion}`).not.toBeInTheDocument();
      for (const key of ["personalServer.test", "personalServer.sendAi", "personalServer.disconnect"]) expect(button(key)).toBeEnabled();
      view.unmount();
    }

    await i18n.changeLanguage("it");
    open(connection(), serverState({ apiVersion: 2, serverVersion: MIN_SERVER_VERSION }));
    render(<Harness />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(document.querySelector("[data-server-update-required]")).toBeNull();
  });

  it.each(["en", "it"] as const)("offers the server's own updater in the notice when this device may use it, and only there (%s)", async (language) => {
    await i18n.changeLanguage(language);
    network({ updates: { installedVersion: "0.0.1", latestVersion: MIN_SERVER_VERSION, available: true, canRequest: true, supervised: true, hasUpdateScope: true, reason: undefined } });
    open(connection(), serverState({ serverVersion: "0.0.1" }));
    render(<Harness />);
    const update = t("personalServer.updates.update", { version: MIN_SERVER_VERSION });
    const notice = document.querySelector("[data-server-update-required]") as HTMLElement;
    expect(await within(notice).findByRole("button", { name: update })).toBeEnabled();
    expect(screen.getAllByRole("button", { name: update })).toHaveLength(1);
  });

  it.each(["en", "it"] as const)("says why a failed update failed, under the notice, and shows the server's words as plain text (%s)", async (language) => {
    await i18n.changeLanguage(language);
    const detail = "install failed (E404): 404 Not Found - GET https://registry.npmjs.org/narrarium-server/-/narrarium-server-9.9.9.tgz <b>not bold</b>";
    network({ updates: { installedVersion: "0.2.0", latestVersion: "9.9.9", available: true, canRequest: true, supervised: true, hasUpdateScope: true, reason: undefined, lastUpdate: { requestId: "r1", version: "9.9.9", fromVersion: "0.2.0", outcome: "failed", at: "2026-12-15T10:00:00.000Z", detail } } });
    open(connection(), serverState({ serverVersion: "0.2.0" }, { updates: { installedVersion: "0.2.0", latestVersion: "9.9.9", available: true, canRequest: true, supervised: true, hasUpdateScope: true, reason: undefined, lastUpdate: { requestId: "r1", version: "9.9.9", fromVersion: "0.2.0", outcome: "failed", at: "2026-12-15T10:00:00.000Z", detail } } as never }));
    render(<Harness />);
    const shown = await screen.findByTestId("update-failed-detail");
    expect(shown).toHaveTextContent(`${t("personalServer.updates.detailLabel")}: ${detail}`);
    expect(shown.querySelector("b")).toBeNull();
  });

  it("says where to update a server this device may not update", async () => {
    network();
    open(connection(), serverState({ serverVersion: "0.0.1" }));
    render(<Harness />);
    const notice = document.querySelector("[data-server-update-required]") as HTMLElement;
    expect(notice).toHaveTextContent(t("personalServer.updateRequired.below"));
  });

  it("is not judged while pairing either", async () => {
    const owner = approval();
    network({ pairing: { requestVerification: "4821", approval: owner.promise } });
    await startPairing();
    await waitFor(() => expect(waiting()).toHaveTextContent("4821"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    owner.approve();
    await waitFor(() => expect(useSettingsStore.getState().settings.personalServer?.token).toBe(TOKEN));
  });
});

describe("disconnecting", () => {
  it("signs out on the server first, with the token this device still holds, and then forgets it", async () => {
    network();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    let tokenWhenSignedOut: string | undefined;
    const signOut = vi.spyOn(NarrariumServerClient.prototype, "signOut").mockImplementation(async () => {
      tokenWhenSignedOut = useSettingsStore.getState().settings.personalServer?.token;
      return { revoked: true };
    });
    open(connection());
    render(<Harness />);
    fireEvent.click(button("personalServer.disconnect"));
    await waitFor(() => expect(useSettingsStore.getState().settings.personalServer).toBeUndefined());
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(tokenWhenSignedOut).toBe(TOKEN);
    expect(mocks.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: t("personalServer.disconnectUnrevoked.title") }));
  });

  it("forgets the token even when the server cannot be reached, and says it may still be valid there", async () => {
    network();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(NarrariumServerClient.prototype, "signOut").mockRejectedValue(new ServerRequestError("The personal server is not reachable.", 0, "unreachable"));
    open(connection());
    render(<Harness />);
    fireEvent.click(button("personalServer.disconnect"));
    await waitFor(() => expect(useSettingsStore.getState().settings.personalServer).toBeUndefined());
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: t("personalServer.disconnectUnrevoked.title") })));
    expect(mocks.onSave).toHaveBeenCalled();
  });

  it("stays quiet when the token was already revoked", async () => {
    network();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(NarrariumServerClient.prototype, "signOut").mockResolvedValue({ revoked: false });
    open(connection());
    render(<Harness />);
    fireEvent.click(button("personalServer.disconnect"));
    await waitFor(() => expect(useSettingsStore.getState().settings.personalServer).toBeUndefined());
    expect(mocks.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: t("personalServer.disconnectUnrevoked.title") }));
  });
});
