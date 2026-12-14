import { useEffect, useState } from "react";

export type MicPermission = "granted" | "denied" | "prompt" | "unknown";

type PermissionsApi = { query(descriptor: { name: string }): Promise<{ state: string; addEventListener?(type: "change", listener: () => void): void; removeEventListener?(type: "change", listener: () => void): void }> };

/** What the browser says about the microphone for this site (`unknown` where the Permissions API cannot tell, as in Safari or Firefox for the microphone). It follows changes. */
export function useMicPermission(refresh = 0): MicPermission {
  const [state, setState] = useState<MicPermission>("unknown");
  useEffect(() => {
    const permissions = typeof navigator === "undefined" ? undefined : (navigator as unknown as { permissions?: PermissionsApi }).permissions;
    if (!permissions || typeof permissions.query !== "function") return undefined;
    let cancelled = false;
    let status: Awaited<ReturnType<PermissionsApi["query"]>> | null = null;
    const read = () => {
      if (!status || cancelled) return;
      setState(status.state === "granted" || status.state === "denied" || status.state === "prompt" ? status.state : "unknown");
    };
    permissions.query({ name: "microphone" }).then((result) => {
      status = result;
      read();
      result.addEventListener?.("change", read);
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      status?.removeEventListener?.("change", read);
    };
  }, [refresh]);
  return state;
}
