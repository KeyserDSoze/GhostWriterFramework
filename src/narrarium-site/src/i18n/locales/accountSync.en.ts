/** Texts of the page Account & Sync and of its dialogs, loaded with them (see `@/i18n/accountSync`): the app entry keeps the indicator of the sync and the errors of the connections. */
export default {
  accountSync: {
    loading: "Loading local connections…",
    local: {
      initializing: "Initializing…",
      books_one: "{{count}} book",
      books_other: "{{count}} books",
      chats_one: "{{count}} chat",
      chats_other: "{{count}} chats",
    },
    card: {
      notConnected: "Not connected",
      status: "Status: {{state}}",
      lastSync: "Last sync",
      dataSync: "Account data sync",
      sync: "Sync",
      reconnect: "Reconnect",
      connect: "Connect",
      connectOAuth: "Connect OAuth",
      disconnect: "Disconnect",
      deleteRemote: "Delete remote",
      lastError: "Last error",
    },
    credentials: {
      longLived: "Long-lived credentials: active, they renew themselves.",
      longLivedMemory: "Long-lived credentials: active while this tab stays open. This device does not remember the connection, so you will have to reconnect after closing it.",
      sessionGoogle: "Session credentials: after about an hour you have to reconnect.",
      sessionMicrosoft: "Session credentials: after about 24 hours you have to reconnect.",
      sessionNoLongLivedGoogle: "This connection lasts about an hour because long-lived sign-in is not enabled on this site yet. You will be asked to reconnect Google Drive.",
      sessionNoLongLivedMicrosoft: "This connection lasts about a day because long-lived sign-in is not enabled on this site yet. You will be asked to reconnect OneDrive.",
      explain: "Long-lived credentials renew themselves quietly in the background, so syncing keeps working without signing in again. Session credentials stop working after a short time and ask you to sign in again.",
      upgrade: "Switch to long-lived credentials",
      googleNoRefresh: "Google connected the account, but did not issue long-lived credentials this time. To get them, remove Narrarium from the third-party access of your Google Account, then choose “Switch to long-lived credentials” again.",
      rememberHint: "Long-lived credentials are kept on this device only while this is on.",
      googleRevokes: "Disconnecting also revokes the long-lived credentials at Google.",
      microsoftNoRevoke: "Microsoft does not allow revoking access from here: disconnecting only forgets the credentials on this device. To revoke the access completely, use the app permissions page of your Microsoft account.",
    },
    microsoftSignIn: {
      waiting: "Waiting for the Microsoft sign-in window…",
      hint: "Finish signing in in the window that opened. If you closed it, press Connect again.",
    },
  },
};
