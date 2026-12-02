import { vi } from "vitest";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { setAiOperationAccountScope } from "@/assistant/accountScopedOperation";
import { useSettingsStore } from "@/store/settingsStore";
import type { AppSettings, ChatCapability } from "@/types/settings";
import { createFakeProvider, streamedReply, textReply, toolReply, type FakeProvider, type ProviderCall } from "./fakeProvider";
import { chatModel, compatible, endpointsOf, settingsOf } from "./aiFixtures";

/** The integration the route of the capability under test names, its model, and the model of the route's fallback (when the test asks for one). */
export const ROUTED = { integration: "routed", model: "model-routed", fallback: "model-routed-fallback" } as const;
/** The integration every other task reaches (the Default route and the default integration for writing), and its model. */
export const OTHER = { integration: "other", model: "model-other" } as const;

/** A request as a provider received it: which integration's endpoint, the model it asked, the function it forced and its messages. */
export interface RoutedCall {
  /** The integration whose endpoint received it (`https://<integration>.example.test/v1/…`). */
  integration: string;
  model: string;
  /** The function the request forced, when it asked a structured reply. */
  tool: string | null;
  system: string;
  user: string;
  call: ProviderCall;
}

/** What a reply function gives back: the arguments of the function the call forces (or the text of a plain reply), or a `Response` sent as it is. */
export type RoutedReply = (call: RoutedCall) => unknown | Response | Promise<unknown | Response>;

export interface RoutedProvider {
  settings: AppSettings;
  /** Every request any integration received, in order. */
  calls: RoutedCall[];
  provider: FakeProvider;
  /** Answers the next requests with another function. */
  answer(reply: RoutedReply): void;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => (typeof part === "string" ? part : typeof part?.text === "string" ? part.text : "")).join("");
  return "";
}

function routedCallOf(call: ProviderCall): RoutedCall {
  const body = call.body ?? {};
  const messages: Array<{ role?: string; content?: unknown }> = Array.isArray(body.messages) ? body.messages : [];
  const said = (role: string) => messages.filter((message) => message.role === role).map((message) => textOf(message.content)).join("\n\n");
  return {
    integration: new URL(call.url).hostname.replace(/\.example\.test$/, ""),
    model: String(body.model ?? ""),
    tool: body.tools?.[0]?.function?.name ?? null,
    system: said("system"),
    user: said("user"),
    call,
  };
}

/**
 * The AI of the app faked at its only boundary, `fetch`, for the tests that claim a real call routed by the AI Router (B51, A25): the settings route
 * `capability` to an integration and a model of its own (`ROUTED`) and everything else — the Default route, the default integration for writing — to
 * another (`OTHER`), so a call that does not go where the author's route says is seen reaching the wrong host or model. Nothing above `fetch` is replaced:
 * the router, the engine's client, its reading of the reply and its records are the app's. Installs the settings and the `fetch` (undone by
 * `vi.unstubAllGlobals`), and makes the tests' workspace the active one, as the app does before its first call. Each candidate is asked once unless
 * `extra` gives a retry policy; `fallback` gives the route of the capability a second model of the same integration after its primary.
 */
export function useRoutedProvider(capability: ChatCapability, reply: RoutedReply, extra: Partial<AppSettings> = {}, options: { fallback?: boolean } = {}): RoutedProvider {
  const routed = compatible(ROUTED.integration, [chatModel(ROUTED.model), ...(options.fallback ? [chatModel(ROUTED.fallback)] : [])]);
  const other = compatible(OTHER.integration, [chatModel(OTHER.model)]);
  const target = (fixture: typeof routed, model: string, fallbacks: string[] = []) => ({ primary: { integrationId: fixture.integration.id, model }, fallbacks: fallbacks.map((name) => ({ integrationId: fixture.integration.id, model: name })) });
  const settings = settingsOf([other, routed], {
    defaultWritingIntegrationId: OTHER.integration,
    taskRouting: { default: target(other, OTHER.model), [capability]: target(routed, ROUTED.model, options.fallback ? [ROUTED.fallback] : []) },
    aiRetryPolicy: { retries: 0 },
    ...extra,
  });
  let current = reply;
  const calls: RoutedCall[] = [];
  const provider = createFakeProvider(endpointsOf([routed, other]), async (call) => {
    const seen = routedCallOf(call);
    calls.push(seen);
    const value = await current(seen);
    if (value instanceof Response) return value;
    if (seen.tool) return toolReply(value);
    return call.body?.stream ? streamedReply(String(value ?? "")) : textReply(String(value ?? ""));
  });
  vi.stubGlobal("fetch", provider.fetch);
  useSettingsStore.setState({ settings });
  setAiOperationAccountScope(localWorkspaceScope());
  return { settings, calls, provider, answer: (next) => { current = next; } };
}

/** A reply for the tests that expect no AI call at all: a call that comes is recorded (and the test sees it in `calls`), and fails. */
export const noCallExpected: RoutedReply = () => new Response(JSON.stringify({ error: { message: "no AI call was expected" } }), { status: 400, headers: { "content-type": "application/json" } });

/** The integration and the model each family of the editorial team is routed to by `useFamilyProvider`: named after the family. */
export const familyRoute = (family: string) => ({ integration: `fam-${family}`, model: `model-${family}` });

/**
 * The AI of the app faked at `fetch` for a whole editorial run, each family of the team routed to an integration and a model of its own
 * (`familyRoute`) and everything else to `OTHER`: what each request says is the engine's fake model's answer to it (`answer`, read from the function the
 * request forces and its messages), so a run goes to its end as with the engine's fake, while the integration and the model of every request are seen.
 */
export function useFamilyProvider(families: readonly ChatCapability[], answer: (request: { system: string; user: string; json?: { name: string; description: string; parameters: Record<string, unknown> } }) => Promise<{ text?: string; json?: unknown }>, extra: Partial<AppSettings> = {}): RoutedProvider {
  const fixtures = families.map((family) => compatible(familyRoute(family).integration, [chatModel(familyRoute(family).model)]));
  const other = compatible(OTHER.integration, [chatModel(OTHER.model)]);
  const settings = settingsOf([other, ...fixtures], {
    defaultWritingIntegrationId: OTHER.integration,
    taskRouting: {
      default: { primary: { integrationId: OTHER.integration, model: OTHER.model }, fallbacks: [] },
      ...Object.fromEntries(families.map((family) => [family, { primary: { integrationId: familyRoute(family).integration, model: familyRoute(family).model }, fallbacks: [] }])),
    },
    aiRetryPolicy: { retries: 0 },
    ...extra,
  });
  const calls: RoutedCall[] = [];
  const provider = createFakeProvider(endpointsOf([other, ...fixtures]), async (call) => {
    const seen = routedCallOf(call);
    calls.push(seen);
    const parameters = (call.body?.tools?.[0]?.function?.parameters ?? {}) as Record<string, unknown>;
    const response = await answer({ system: seen.system, user: seen.user, ...(seen.tool ? { json: { name: seen.tool, description: "", parameters } } : {}) });
    if (seen.tool) return toolReply(response.json);
    return call.body?.stream ? streamedReply(response.text ?? "") : textReply(response.text ?? "");
  });
  vi.stubGlobal("fetch", provider.fetch);
  useSettingsStore.setState({ settings });
  setAiOperationAccountScope(localWorkspaceScope());
  return { settings, calls, provider, answer: () => { throw new Error("useFamilyProvider answers with the engine's fake model"); } };
}
