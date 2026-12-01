/**
 * What each command does, with its outside world injected (API, terminal, files' home, the `claude` command) so the
 * tests run it end to end on temporary directories. The rules live in the install plan (plan.ts) and the formats in
 * the destinations (destinations.ts); this file asks, fetches and prints.
 */
import { ProtogridError, type Api, type Connection, type Extension } from "./api.js";
import { CLIENTS, findClient, type ClientSpec, type Env, type Location, type Scope } from "./clients.js";
import { destinationFor, type RunClaude } from "./destinations.js";
import { CliError } from "./errors.js";
import { gateRules, judgeGate, planInstall } from "./plan.js";
import type { Prompter } from "./prompt.js";

export { CliError };

export interface Deps {
  api: Api;
  prompter: Prompter;
  env: Env;
  out: (line: string) => void;
  /** Errors and refusals, on their own stream so a script can tell them from results. */
  err: (line: string) => void;
  /** Runs `claude` with these arguments (never through a shell); `notFound` when it is not installed. */
  runClaude: RunClaude;
}

export interface AddOptions {
  client: string;
  scope: Scope;
  yes: boolean;
  prompt: boolean;
  minQuality?: number | undefined;
  dryRun: boolean;
}

function client(id: string): ClientSpec {
  const c = findClient(id);
  if (!c) throw new CliError(`unknown client "${id}"; one of: ${CLIENTS.map((x) => x.id).join(", ")}`, 2);
  return c;
}

function located(c: ClientSpec, env: Env, scope: Scope): Location {
  const loc = c.locate(env, scope);
  if (!loc)
    throw new CliError(
      `${c.label} has no ${scope} configuration; use --scope ${scope === "user" ? "project" : "user"}`,
      2,
    );
  return loc;
}

const apiMessage = (e: unknown, name: string): CliError => {
  if (e instanceof ProtogridError && e.status === 404)
    return new CliError(`no server named "${name}" in the registry; try: protogridctl search <words>`, 1);
  if (e instanceof ProtogridError) return new CliError(`the registry answered ${e.status}: ${e.message}`, 1);
  return new CliError(`the registry could not be reached: ${(e as Error).message}`, 1);
};

async function connection(d: Deps, name: string, target: ClientSpec["target"]): Promise<Connection> {
  try {
    return await d.api.getConnection(name, target);
  } catch (e) {
    if (e instanceof ProtogridError && [403, 409, 410].includes(e.status))
      throw new CliError(`no connection offered: ${e.message}`, 1);
    throw apiMessage(e, name);
  }
}

/** A yes from the person, or `--yes`; without a terminal, the reasons and how to go on anyway. */
async function confirmed(d: Deps, yes: boolean, question: string, refusal: string): Promise<void> {
  if (yes) return;
  if (!d.prompter.interactive) throw new CliError(refusal, 3);
  if (!(await d.prompter.confirm(question))) throw new CliError("not installed", 3);
}

export async function add(name: string, o: AddOptions, d: Deps): Promise<void> {
  const c = client(o.client);
  const dest = destinationFor(located(c, d.env, o.scope), d.runClaude);

  // 1. The gate, before anything else is fetched.
  let gate;
  try {
    gate = await d.api.gate(name, gateRules(o.minQuality));
  } catch (e) {
    throw apiMessage(e, name);
  }
  const verdict = judgeGate(gate);
  for (const l of verdict.summary) d.out(l);
  if (verdict.refused) throw new CliError("not installed", 3);

  // 2. The entry in the client's own shape, and the plan for it.
  const conn = await connection(d, name, c.target);
  const plan = planInstall({
    verdict,
    gate,
    conn,
    client: c,
    entry: conn.kind === "bundle" ? null : dest.entryOf(conn),
  });
  if (plan.kind === "elsewhere") return d.out(plan.message);
  for (const l of plan.warnings) d.out(l);
  if (plan.doubts.length > 0)
    await confirmed(
      d,
      o.yes,
      "Install it anyway?",
      `not installed: ${plan.doubts.join("; ")}; rerun with --yes to install anyway`,
    );

  // 3. Secrets: asked for, written only to the local file.
  const answers = new Map<string, string>();
  if (plan.ask.length > 0 && o.prompt && d.prompter.interactive && !o.dryRun && dest.writes) {
    for (const s of plan.ask) {
      const v = await d.prompter.secret(
        `${s.name} (${s.where}, written only to your ${c.label} config; empty keeps the placeholder): `,
      );
      if (v) answers.set(s.name, v);
    }
  }
  if (!dest.writes) {
    for (const l of dest.install(conn.key, plan.entry, answers)) d.out(l);
    return;
  }

  // 4. Write it.
  const exists = dest.has(conn.key);
  if (o.dryRun) {
    for (const l of dest.preview(conn.key, plan.entry, exists)) d.out(l);
    return;
  }
  if (exists && !o.yes) {
    const where = `"${conn.key}" is already in ${dest.where}`;
    if (!d.prompter.interactive) throw new CliError(`${where}; rerun with --yes to replace it`, 1);
    if (!(await d.prompter.confirm(`${where}. Replace it?`))) throw new CliError("left as it was", 1);
  }
  for (const l of dest.install(conn.key, plan.entry, answers)) d.out(l);
  const missing = plan.ask.filter((s) => !answers.has(s.name));
  if (missing.length > 0)
    d.out(
      `Fill in before use: ${missing.map((s) => `\${${s.name}}`).join(", ")} (${missing.map((s) => s.where).join(", ")}).`,
    );
  for (const l of plan.after) d.out(l);
}

export async function remove(
  nameOrKey: string,
  o: { client: string; scope: Scope; dryRun: boolean },
  d: Deps,
): Promise<void> {
  const c = client(o.client);
  const dest = destinationFor(located(c, d.env, o.scope), d.runClaude);
  // A registry name gives the key the API used when adding it; anything else is taken as the key itself.
  let key = nameOrKey;
  if (nameOrKey.includes("/")) {
    try {
      key = (await d.api.getConnection(nameOrKey, c.target)).key;
    } catch (e) {
      if (!(e instanceof ProtogridError && e.status === 404)) throw apiMessage(e, nameOrKey);
    }
  }
  for (const l of o.dryRun ? dest.previewRemove(key) : dest.remove(key)) d.out(l);
}

export async function search(q: string, limit: number, d: Deps, extensions: Extension[] = []): Promise<void> {
  let results;
  try {
    results = (await d.api.search({ q, limit, extensions })).results;
  } catch (e) {
    throw apiMessage(e, q);
  }
  if (results.length === 0) return d.out("No servers found.");
  for (const r of results) {
    const uses = r.extensions?.length ? `uses ${[...r.extensions].sort().join(", ")}` : null;
    const facts = [
      r.connection_class,
      r.quality_score != null ? `quality ${r.quality_score}` : null,
      r.owner_verified ? "owner verified" : null,
      uses,
      ...(r.quality_flags ?? []),
    ].filter(Boolean);
    d.out(`${r.name}  ${facts.join(" · ")}`);
    const about = (r.title || r.description || "").replace(/\s+/g, " ").trim();
    if (about) d.out(`  ${about.length > 110 ? `${about.slice(0, 107)}...` : about}`);
  }
  d.out(`\nAdd one: protogridctl add <name> --client <${CLIENTS.map((c) => c.id).join("|")}>`);
}

export function listClients(d: Deps): void {
  for (const c of CLIENTS) {
    const where = (s: Scope) => {
      const l = c.locate(d.env, s);
      return !l
        ? "-"
        : l.format === "command"
          ? "claude mcp add-json"
          : l.format === "print"
            ? `${l.path} (printed, not written)`
            : l.path!;
    };
    d.out(`${c.id.padEnd(15)} ${c.label}`);
    d.out(`  user:    ${where("user")}`);
    d.out(`  project: ${where("project")}`);
  }
}
