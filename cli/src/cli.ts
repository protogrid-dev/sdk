#!/usr/bin/env node
/** protogridctl: find MCP servers in the protogrid registry and add them to an MCP client, checked first. */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createApi } from "./api.js";
import { parseInvocation, usageLines } from "./args.js";
import { CLIENTS, envFromProcess } from "./clients.js";
import { add, CliError, listClients, remove, search, type Deps } from "./commands.js";
import { terminalPrompter } from "./prompt.js";

const VERSION = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string })
  .version;

const HELP = `protogridctl ${VERSION}: add MCP servers to your client from the protogrid registry, checked first.

Usage:
${usageLines().join("\n")}

Clients: ${CLIENTS.map((c) => c.id).join(", ")}

add checks the server first (quality, hidden text, instructions aimed at the model, known vulnerabilities) and asks
before installing one that fails; --min-quality refuses a lower score. Keys and tokens are asked for and written only
to your client's config file; nothing you type is sent to protogrid. The previous file is kept as <file>.bak.

Environment: PROTOGRID_API_URL (default https://api.protogrid.dev), PROTOGRID_API_KEY (optional, raises limits).
Docs: https://docs.protogrid.dev/guides/install-cli/`;

export async function main(argv: string[], deps?: Partial<Deps>): Promise<number> {
  const out = deps?.out ?? ((line: string) => void process.stdout.write(`${line}\n`));
  const err = deps?.err ?? ((line: string) => void process.stderr.write(`${line}\n`));
  try {
    const inv = parseInvocation(argv);
    if (inv.command === "version") return (out(VERSION), 0);
    if (inv.command === "help") return (inv.code === 0 ? out(HELP) : err(HELP), inv.code);
    const d: Deps = {
      api:
        deps?.api ??
        createApi({
          baseUrl: process.env["PROTOGRID_API_URL"],
          apiKey: process.env["PROTOGRID_API_KEY"],
          version: VERSION,
        }),
      prompter: deps?.prompter ?? terminalPrompter(),
      env: deps?.env ?? envFromProcess(),
      out,
      err,
      runClaude:
        deps?.runClaude ??
        ((args) => {
          const r = spawnSync("claude", args, { encoding: "utf8", shell: false });
          return {
            status: r.status,
            notFound: (r.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT",
            stderr: r.stderr ?? "",
          };
        }),
    };
    switch (inv.command) {
      case "search":
        await search(inv.q, inv.limit, d, inv.extensions);
        break;
      case "add":
        await add(inv.name, inv.options, d);
        break;
      case "remove":
        await remove(inv.name, inv.options, d);
        break;
      case "clients":
        listClients(d);
        break;
    }
    return 0;
  } catch (e) {
    if (e instanceof CliError) {
      err(
        `protogridctl: ${e.message}${e.code === 2 ? "\nRun protogridctl --help for the commands and their options." : ""}`,
      );
      return e.code;
    }
    throw e;
  }
}

// Run when executed (npx, the bin link), not when imported by the tests.
const invoked = process.argv[1] ? new URL(`file://${process.argv[1]}`).href : "";
if (import.meta.url === invoked || /protogridctl$/.test(process.argv[1] ?? "")) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      process.stderr.write(`protogridctl: ${(e as Error).stack ?? e}\n`);
      process.exit(1);
    },
  );
}
