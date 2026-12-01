/**
 * Destinations: where an MCP client keeps its servers for one scope, and how an entry goes in or comes out. One
 * adapter per format (a JSON file under a root key, Codex's TOML file, the `claude` command, text printed to paste),
 * behind one interface, so the commands never branch on the format.
 */
import { existsSync, readFileSync } from "node:fs";
import type { Connection } from "./api.js";
import type { Location } from "./clients.js";
import { CliError } from "./errors.js";
import {
  ConfigError,
  hasJsonEntry,
  hasTomlServer,
  jsonText,
  readJsonConfig,
  withJsonEntry,
  withoutJsonEntry,
  withoutTomlServer,
  withTomlServer,
  writeConfig,
} from "./files.js";

/** A server's entry as the API formats it for the client: an object (JSON clients, `claude`) or text (TOML, YAML). */
export type Entry = { kind: "json"; value: Record<string, unknown> } | { kind: "text"; value: string };

/** Values typed for `${NAME}` placeholders, by name. */
export type Answers = ReadonlyMap<string, string>;

export interface Destination {
  /** False when the entry is only shown for the person to paste: nothing is asked for or written. */
  readonly writes: boolean;
  /** Where entries go, for messages: the file, or the client's own state. */
  readonly where: string;
  /** The entry for this destination in a connection block of its client's target, or null when it holds none. */
  entryOf(conn: Connection): Entry | null;
  /** Whether a server with this key is already there (always false where that cannot be known). */
  has(key: string): boolean;
  /** What `install` would do, without doing it (`--dry-run`); placeholders are shown unfilled. */
  preview(key: string, entry: Entry, exists: boolean): string[];
  /** Puts the entry in with the answers filled in, and says what it did; a file holding answers is made private. */
  install(key: string, entry: Entry, answers: Answers): string[];
  /** What `remove` would do, without doing it; throws when the key is not there. */
  previewRemove(key: string): string[];
  /** Takes the entry out and says what it did; throws when the key is not there. */
  remove(key: string): string[];
}

/** Runs `claude` with these arguments (never through a shell); `notFound` when it is not installed. */
export type RunClaude = (args: string[]) => { status: number | null; notFound: boolean; stderr: string };

export function destinationFor(loc: Location, runClaude: RunClaude): Destination {
  switch (loc.format) {
    case "json":
      return jsonFile(loc.path!, loc.rootKey!, loc.newFile);
    case "toml":
      return codexToml(loc.path!);
    case "command":
      return claudeCommand(runClaude);
    case "print":
      return printed(loc.path!);
  }
}

/** Replaces `${NAME}` in every string of `value` with the answers given. */
export function fill(value: unknown, answers: Answers, escape: (s: string) => string = (s) => s): unknown {
  if (typeof value === "string")
    return value.replace(/\$\{([^}]+)\}/g, (all, n: string) => (answers.has(n) ? escape(answers.get(n)!) : all));
  if (Array.isArray(value)) return value.map((v) => fill(v, answers, escape));
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, answers, escape)]));
  return value;
}

/** A TOML basic string's escapes, for a value placed inside the API's quotes. */
const tomlEscape = (s: string) => JSON.stringify(s).slice(1, -1);

/** A config file that cannot be edited safely is the person's to fix: its message, exit 1. */
const safely = <T>(f: () => T): T => {
  try {
    return f();
  } catch (e) {
    if (e instanceof ConfigError) throw new CliError(e.message, 1);
    throw e;
  }
};

/** The object the API gives under `rootKey` for this key; the API names it after the client's own root key. */
const jsonEntry = (conn: Connection, rootKey: string): Entry | null => {
  const servers = (conn.connection as Record<string, Record<string, unknown>> | null)?.[rootKey];
  const value = servers?.[conn.key];
  return value && typeof value === "object" ? { kind: "json", value: value as Record<string, unknown> } : null;
};

const textEntry = (conn: Connection): Entry | null =>
  typeof conn.connection === "string" ? { kind: "text", value: conn.connection } : null;

const trimmed = (s: string) => s.replace(/\s+$/, "");
const kept = (backup: string | null) => (backup ? ` (previous file kept as ${backup})` : "");
const notThere = (key: string, path: string) => new CliError(`"${key}" is not in ${path}`, 1);

function jsonFile(path: string, rootKey: string, newFile: Record<string, unknown> | undefined): Destination {
  const has = (key: string) => safely(() => hasJsonEntry(readJsonConfig(path), rootKey, key, path));
  return {
    writes: true,
    where: path,
    entryOf: (conn) => jsonEntry(conn, rootKey),
    has,
    preview: (key, entry, exists) => [
      `Would ${exists ? "replace" : "add"} "${key}" in ${path}:`,
      JSON.stringify(entry.value, null, 2),
    ],
    install: (key, entry, answers) =>
      safely(() => {
        const doc = readJsonConfig(path);
        const exists = hasJsonEntry(doc, rootKey, key, path);
        const content = jsonText(withJsonEntry(doc, rootKey, key, fill(entry.value, answers), path, newFile));
        const { backup } = writeConfig(path, content, { secret: answers.size > 0 });
        return [`${exists ? "Replaced" : "Added"} "${key}" in ${path}${kept(backup)}.`];
      }),
    previewRemove: (key) => {
      if (!has(key)) throw notThere(key, path);
      return [`Would remove "${key}" from ${path}.`];
    },
    remove: (key) =>
      safely(() => {
        const doc = readJsonConfig(path);
        if (!doc || !hasJsonEntry(doc, rootKey, key, path)) throw notThere(key, path);
        const { backup } = writeConfig(path, jsonText(withoutJsonEntry(doc, rootKey, key, path)), { secret: false });
        return [`Removed "${key}" from ${path}${kept(backup)}.`];
      }),
  };
}

function codexToml(path: string): Destination {
  const read = () => (existsSync(path) ? readFileSync(path, "utf8") : "");
  const has = (key: string) => hasTomlServer(read(), key);
  return {
    writes: true,
    where: path,
    entryOf: textEntry,
    has,
    preview: (key, entry, exists) => [
      `Would ${exists ? "replace" : "add"} "${key}" in ${path}:`,
      trimmed(String(entry.value)),
    ],
    install: (key, entry, answers) => {
      const current = read();
      const exists = hasTomlServer(current, key);
      const block = String(fill(String(entry.value), answers, tomlEscape));
      const { backup } = writeConfig(path, withTomlServer(current, key, block), { secret: answers.size > 0 });
      return [`${exists ? "Replaced" : "Added"} "${key}" in ${path}${kept(backup)}.`];
    },
    previewRemove: (key) => {
      if (!has(key)) throw notThere(key, path);
      return [`Would remove "${key}" from ${path}.`];
    },
    remove: (key) => {
      const current = read();
      if (!hasTomlServer(current, key)) throw notThere(key, path);
      const { backup } = writeConfig(path, withoutTomlServer(current, key), { secret: false });
      return [`Removed "${key}" from ${path}${kept(backup)}.`];
    },
  };
}

/** Claude Code's user scope lives in its own state, so its command adds and removes servers there. */
function claudeCommand(runClaude: RunClaude): Destination {
  const run = (args: string[], byHand: string) => {
    const r = runClaude(args);
    if (r.notFound) throw new CliError(`the claude command was not found; run: ${byHand}`, 1);
    if (r.status !== 0)
      throw new CliError(`claude ${args.slice(0, 2).join(" ")} failed: ${r.stderr.trim() || `exit ${r.status}`}`, 1);
  };
  const addLine = (key: string, entry: Entry) =>
    `claude mcp add-json ${key} '${JSON.stringify(entry.value)}' --scope user`;
  return {
    writes: true,
    where: "Claude Code (user scope)",
    entryOf: (conn) => jsonEntry(conn, "mcpServers"),
    has: () => false,
    preview: (key, entry) => [`Would run: ${addLine(key, entry)}`],
    install: (key, entry, answers) => {
      run(["mcp", "add-json", key, JSON.stringify(fill(entry.value, answers)), "--scope", "user"], addLine(key, entry));
      return [`Added "${key}" to Claude Code (user scope).`];
    },
    previewRemove: (key) => [`Would run: claude mcp remove ${key} --scope user`],
    remove: (key) => {
      run(["mcp", "remove", key, "--scope", "user"], `claude mcp remove ${key} --scope user`);
      return [`Removed "${key}" from Claude Code (user scope).`];
    },
  };
}

/** Goose: no writer yet, so the entry is printed for the person to paste into its file. */
function printed(path: string): Destination {
  const show = (entry: Entry) => [`Add this to ${path}:`, trimmed(String(entry.value))];
  const byHand = (key: string): never => {
    throw new CliError(`remove "${key}" from ${path} by hand`, 1);
  };
  return {
    writes: false,
    where: path,
    entryOf: textEntry,
    has: () => false,
    preview: (_key, entry) => show(entry),
    install: (_key, entry) => show(entry),
    previewRemove: byHand,
    remove: byHand,
  };
}
