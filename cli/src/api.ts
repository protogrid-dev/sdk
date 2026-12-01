/**
 * The registry calls protogridctl makes, through @protogrid/sdk: public data, no account needed (an API key only
 * raises limits). `Api` is the seam the tests fake; the SDK's client is the one real adapter.
 */
import { ProtogridClient, type ConnectionResponse, type GateResponse } from "@protogrid/sdk";

export { ProtogridError } from "@protogrid/sdk";
export type { ConnectionTarget, Extension, GateRule, GateRules, SearchResult } from "@protogrid/sdk";

export const DEFAULT_API = "https://api.protogrid.dev";

/** MCP extensions a server may use: apps (UI views), skills, tasks, events. */
export const EXTENSIONS = ["apps", "skills", "tasks", "events"] as const;

export type Connection = ConnectionResponse;
export type Gate = GateResponse;
export type Api = Pick<ProtogridClient, "gate" | "getConnection" | "search">;

export function createApi(opts: { baseUrl?: string | undefined; apiKey?: string | undefined; version: string }): Api {
  return new ProtogridClient({
    baseUrl: opts.baseUrl ?? DEFAULT_API,
    apiKey: opts.apiKey,
    userAgent: `protogridctl/${opts.version}`,
  });
}
