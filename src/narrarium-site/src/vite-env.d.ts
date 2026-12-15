/// <reference types="vite/client" />

declare const __APP_VERSION__: string;
declare const __NARRARIUM_E2E_BUILD__: boolean;

interface ImportMetaEnv {
  readonly VITE_GITHUB_APP_CLIENT_ID?: string;
  readonly VITE_GITHUB_APP_SLUG?: string;
}

interface Window {
  __NARRARIUM_ENABLE_E2E_BRIDGE__?: boolean;
  /** E2E builds only: the Client ID of the GitHub App and the broker that the server's own GitHub connection starts with, in place of the build's (see `serverGitHubSite`). */
  __serverGitHubSiteForTests?: { clientId: string; broker: string };
  __narrariumE2e?: {
    upgradeStorage(repoId: string, accountIdentity: string): Promise<import("./e2eBridge").E2eStorageUpgradeResult>;
    closeRewriteStorage(): Promise<void>;
    writePrimaryFile(repoId: string, path: string, nextText: string, abort?: boolean): Promise<{ before: unknown; after: unknown; error: { name: string; message: string } | null }>;
    writePrimaryFiles(repoId: string, writes: Array<{ path: string; text: string }>): Promise<{ files: unknown[]; error: { name: string; message: string } | null }>;
    crashForceRemoval(target: import("./e2eBridge").E2eRepositoryMaintenanceTarget, phase: Parameters<typeof import("./repository/repositoryMaintenance").crashNextMaintenanceRemovalForTests>[0]): Promise<string | null>;
    resumeForceRemoval(target: import("./e2eBridge").E2eRepositoryMaintenanceTarget): ReturnType<typeof import("./repository/repositoryMaintenance").forceRemoveRepositoryWithoutBackup>;
    inspectRepository(repoId: string, accountIdentity: string): Promise<{ repository: unknown; files: unknown[] }>;
    /** The page has unsaved changes and its save fails with `message`: what an update does when what is being edited cannot be saved first. */
    failNextSave(message: string): void;
    /** The page has unsaved changes and its save works: an update must not go over them by itself, and asks. */
    markDirty(): void;
    /** One measured call of `cost` (in USD) that the book on the screen paid for: what the top bar shows as spent. */
    recordSpend(cost: number): Promise<void>;
    setPilotCapabilities(capabilities: { writingCreateRoom: boolean }): Promise<void>;
    /** The library entries of the account's settings as the app holds them now (the folder `root` of a book of a project, its `bookUid`). */
    libraryEntries(): Array<{ id: string; root?: string; bookUid?: string; projectId?: string }>;
  };
}

/** The bundle of the template of a book repository: a chunk of its own, imported only through `loadBookTemplate` (see `@/narrarium/bookTemplate`). */
declare module "@/narrarium/bookTemplate.generated.json" {
  const template: unknown;
  export default template;
}
