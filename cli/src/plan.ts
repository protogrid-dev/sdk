/**
 * The install plan: what installing one server into one destination takes, decided from the registry's answers
 * before anything is asked or written. Pure, so every rule here is tested without a network, a terminal or a disk.
 */
import type { Connection, Gate, GateRule, GateRules } from "./api.js";
import type { ClientSpec } from "./clients.js";
import type { Entry } from "./destinations.js";
import { CliError } from "./errors.js";

/** The rules every install asks the gate for, plus `min_quality` when given. */
export function gateRules(minQuality: number | undefined): GateRules {
  return {
    no_fail: ["tools.hidden_text", "tools.poisoning"],
    exclude_quality_flags: ["known-vulns"],
    ...(minQuality != null ? { min_quality: minQuality } : {}),
  };
}

const CLASS_TEXT: Record<string, string> = {
  R0: "remote, nothing to set up",
  R1: "remote, needs a key or token you hold",
  R2: "remote, signs in with OAuth in your client",
  L0: "local package that runs on your machine",
};

/** Rules no confirmation can accept: a score under `--min-quality`, a blocked or deleted listing. */
const HARD_RULES = new Set<GateRule>(["min_quality", "listing"]);

export interface GateVerdict {
  /** What the person sees about the server: scores, class, owner, a charge per call, each broken rule. */
  summary: string[];
  /** Refused outright: nothing more is fetched. */
  refused: boolean;
  /** Why the install needs a yes (rules a confirmation may accept). */
  doubts: string[];
}

export function judgeGate(gate: Gate): GateVerdict {
  const q = gate.quality;
  const summary = [
    gate.server,
    `  quality ${q.score == null ? "not scored yet" : `${q.score}${q.label ? ` (${q.label})` : ""}`} · trust ${gate.trust.score ?? "-"} · ${gate.class}: ${CLASS_TEXT[gate.class] ?? gate.class} · owner ${gate.owner_verified ? "verified" : "not verified"}`,
  ];
  if (gate.payment)
    summary.push(
      `  charges per call (${gate.payment === "listed" ? "listed with prices in an x402 Bazaar" : "the server says so"}): your client needs a wallet that pays x402`,
    );
  if (gate.pass) return { summary, refused: false, doubts: [] };
  for (const f of gate.failed) summary.push(`  ! ${f.detail}`);
  return { summary, refused: gate.failed.some((f) => HARD_RULES.has(f.rule)), doubts: ["the checks above failed"] };
}

type Secret = Connection["secrets"][number];

export type InstallPlan =
  /** Nothing to install here; `message` says what to do instead. */
  | { kind: "elsewhere"; message: string }
  | {
      kind: "install";
      entry: Entry;
      /** Lines shown before anything is asked. */
      warnings: string[];
      /** Why the install needs a yes; one question covers them all. */
      doubts: string[];
      /** Placeholders in the entry the person may type a value for. */
      ask: Secret[];
      /** Secrets the client reads from its environment, named after the install. */
      fromEnv: Secret[];
      /** Lines shown after a successful install. */
      after: string[];
    };

/** Smithery closed its hosting on 2026-10-31: such an address no longer answers. */
const SMITHERY = /https?:\/\/(server\.smithery\.ai|[^/"\s]*\.run\.tools)(\/|:|"|$)/i;

export function planInstall(input: {
  verdict: GateVerdict;
  gate: Gate;
  conn: Connection;
  client: ClientSpec;
  entry: Entry | null;
}): InstallPlan {
  const { conn, client: c, entry } = input;
  if (conn.kind === "bundle")
    return { kind: "elsewhere", message: `This server ships as a bundle (.mcpb): open it with ${c.label} instead.` };
  if (c.localOnly && conn.kind === "remote") {
    const url = entry?.kind === "json" && typeof entry.value["url"] === "string" ? entry.value["url"] : null;
    return {
      kind: "elsewhere",
      message: `${c.label} adds remote servers as connectors, not in its config file: Settings > Connectors > Add custom connector${url ? `, URL ${url}` : ""}.`,
    };
  }
  if (!entry) throw new CliError("the registry returned no entry for this client", 1);

  const payload = entry.kind === "json" ? JSON.stringify(entry.value) : entry.value;
  const warnings: string[] = [];
  const doubts = [...input.verdict.doubts];
  if (SMITHERY.test(payload)) {
    warnings.push(
      "  ! this address is on Smithery's hosting, closed on 31 October 2026, so it no longer answers; see https://docs.protogrid.dev/guides/moving-from-smithery/",
    );
    doubts.push("the address no longer answers");
  }
  const ask = conn.secrets.filter((s) => payload.includes(`\${${s.name}}`));
  const fromEnv = conn.secrets.filter((s) => !ask.includes(s));
  const after: string[] = [];
  if (fromEnv.length > 0)
    after.push(
      `${c.label} reads ${fromEnv.map((s) => s.name).join(", ")} from the environment: set ${fromEnv.length === 1 ? "it" : "them"} before starting it.`,
    );
  if (conn.kind === "package")
    after.push("This server runs as a local package on your machine when the client starts it.");
  if (input.gate.class === "R2") after.push(`${c.label} will open a sign-in page the first time it connects.`);
  after.push(`Restart ${c.label} or reload its MCP servers to use it.`);
  return { kind: "install", entry, warnings, doubts, ask, fromEnv, after };
}
