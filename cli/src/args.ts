/**
 * The command line: each command declares its own options and checks their values, so an option another command
 * takes is refused (exit 2) instead of ignored. Pure: argv in, an invocation or a CliError out.
 */
import { parseArgs, type ParseArgsConfig } from "node:util";
import { EXTENSIONS, type Extension } from "./api.js";
import { CLIENTS, type Scope } from "./clients.js";
import type { AddOptions } from "./commands.js";
import { CliError } from "./errors.js";

export type Invocation =
  | { command: "help"; code: 0 | 2 }
  | { command: "version" }
  | { command: "search"; q: string; limit: number; extensions: Extension[] }
  | { command: "add"; name: string; options: AddOptions }
  | { command: "remove"; name: string; options: { client: string; scope: Scope; dryRun: boolean } }
  | { command: "clients" };

type Options = NonNullable<ParseArgsConfig["options"]>;
type Values = Record<string, string | boolean | undefined>;

const client = { client: { type: "string", short: "c" } } satisfies Options;
const scope = { scope: { type: "string", default: "user" } } satisfies Options;
const dryRun = { "dry-run": { type: "boolean", default: false } } satisfies Options;

interface CommandSpec {
  usage: string;
  options: Options;
  /** The invocation from the command's own positionals and values; throws CliError(…, 2) on a bad value. */
  read(rest: string[], v: Values): Invocation;
}

const fail = (message: string): never => {
  throw new CliError(message, 2);
};

const wholeNumber = (raw: string, flag: string, min: number, max: number): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : fail(`${flag} is a whole number from ${min} to ${max}`);
};

const oneName = (rest: string[]): string =>
  rest.length === 1
    ? rest[0]!
    : fail("give one server name, such as io.github.owner/server; find one with: protogridctl search <words>");

const needClient = (v: Values): string =>
  typeof v["client"] === "string"
    ? v["client"]
    : fail(`--client is required: one of ${CLIENTS.map((c) => c.id).join(", ")}`);

const readScope = (v: Values): Scope =>
  v["scope"] === "user" || v["scope"] === "project"
    ? v["scope"]
    : fail(`--scope is user or project, not "${String(v["scope"])}"`);

const known = (e: string): e is Extension => (EXTENSIONS as readonly string[]).includes(e);

export const COMMANDS: Record<"search" | "add" | "remove" | "clients", CommandSpec> = {
  search: {
    usage: "search <words...> [--limit N] [--extensions apps,skills,tasks,events]",
    options: { limit: { type: "string", default: "10" }, extensions: { type: "string" } },
    read: (rest, v) => {
      if (rest.length === 0) fail("search needs some words, such as: protogridctl search send email");
      const raw = v["extensions"];
      const extensions = typeof raw === "string" ? raw.split(",").map((e) => e.trim()) : [];
      if (typeof raw === "string" && (extensions.length === 0 || !extensions.every(known)))
        fail(`--extensions takes one or more of ${EXTENSIONS.join(", ")}, separated by commas`);
      return {
        command: "search",
        q: rest.join(" "),
        limit: wholeNumber(String(v["limit"]), "--limit", 1, 50),
        extensions: extensions as Extension[],
      };
    },
  },
  add: {
    usage: "add <server> --client <client> [--scope user|project] [--yes] [--no-prompt] [--min-quality N] [--dry-run]",
    options: {
      ...client,
      ...scope,
      yes: { type: "boolean", short: "y", default: false },
      "no-prompt": { type: "boolean", default: false },
      "min-quality": { type: "string" },
      ...dryRun,
    },
    read: (rest, v) => {
      const min = v["min-quality"];
      const options: AddOptions = {
        client: needClient(v),
        scope: readScope(v),
        yes: v["yes"] === true,
        prompt: v["no-prompt"] !== true,
        minQuality: typeof min === "string" ? wholeNumber(min, "--min-quality", 0, 100) : undefined,
        dryRun: v["dry-run"] === true,
      };
      return { command: "add", name: oneName(rest), options };
    },
  },
  remove: {
    usage: "remove <server> --client <client> [--scope user|project] [--dry-run]",
    options: { ...client, ...scope, ...dryRun },
    read: (rest, v) => ({
      command: "remove",
      name: oneName(rest),
      options: { client: needClient(v), scope: readScope(v), dryRun: v["dry-run"] === true },
    }),
  },
  clients: {
    usage: "clients",
    options: {},
    read: (rest) => (rest.length > 0 ? fail("clients takes no arguments") : { command: "clients" }),
  },
};

const GLOBAL = { help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" } } satisfies Options;

const flags = (o: Options) =>
  Object.entries(o)
    .map(([name, spec]) => `--${name}${spec.short ? ` (-${spec.short})` : ""}`)
    .join(", ");

export function parseInvocation(argv: string[]): Invocation {
  const [first, ...after] = argv;
  // Help and version alone, or before anything else.
  if (first === undefined) return { command: "help", code: 2 };
  if (first === "-h" || first === "--help") return { command: "help", code: 0 };
  if (first === "-v" || first === "--version") return { command: "version" };
  if (first.startsWith("-")) fail(`start with a command (${Object.keys(COMMANDS).join(", ")}), then its options`);
  const name = first as keyof typeof COMMANDS;
  const spec = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : fail(`unknown command "${first}"`);
  let parsed;
  try {
    parsed = parseArgs({ args: after, allowPositionals: true, strict: true, options: { ...GLOBAL, ...spec.options } });
  } catch (e) {
    const code = (e as { code?: string }).code;
    const flag = /'([^']+)'/.exec((e as Error).message)?.[1];
    if (code === "ERR_PARSE_ARGS_UNKNOWN_OPTION")
      fail(
        `${flag ?? "that option"} does not apply to ${first}; ${first} takes ${flags(spec.options) || "no options"}`,
      );
    fail((e as Error).message);
  }
  const { values, positionals } = parsed!;
  if (values.help) return { command: "help", code: 0 };
  if (values.version) return { command: "version" };
  return spec.read(positionals, values as Values);
}

export const usageLines = () => Object.values(COMMANDS).map((c) => `  protogridctl ${c.usage}`);
