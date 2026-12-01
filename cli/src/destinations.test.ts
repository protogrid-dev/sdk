import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Connection } from "./api.js";
import { destinationFor, type Entry } from "./destinations.js";

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "pgctl-dest-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const never = () => {
  throw new Error("claude must not run");
};
const json = (value: Record<string, unknown>): Entry => ({ kind: "json", value });
const conn = (connection: unknown): Connection => ({
  server: "s",
  key: "mail",
  kind: "remote",
  class: "R1",
  content_type: "application/json",
  connection,
  secrets: [],
});

describe("a JSON file", () => {
  it("takes its entry from its own root key, adds it to a new file with the file's opening keys, and keeps the rest", () => {
    const path = join(dir, "opencode.json");
    const d = destinationFor({ format: "json", path, rootKey: "mcp", newFile: { $schema: "s" } }, never);
    expect(d.entryOf(conn({ mcp: { mail: { url: "u" } } }))).toEqual(json({ url: "u" }));
    expect(d.entryOf(conn({ mcpServers: { mail: { url: "u" } } }))).toBeNull();
    expect(d.install("mail", json({ url: "u", token: "${T}" }), new Map([["T", "v"]]))).toEqual([
      `Added "mail" in ${path}.`,
    ]);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ $schema: "s", mcp: { mail: { url: "u", token: "v" } } });
    expect(statSync(path).mode & 0o777).toBe(0o600);
    writeFileSync(path, JSON.stringify({ theme: "dark", mcp: { mail: {}, other: {} } }));
    expect(d.has("mail")).toBe(true);
    expect(d.remove("mail")).toEqual([`Removed "mail" from ${path} (previous file kept as ${path}.bak).`]);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ theme: "dark", mcp: { other: {} } });
    expect(() => d.remove("mail")).toThrow(`"mail" is not in ${path}`);
  });

  it("refuses a file that is not plain JSON instead of rewriting it", () => {
    const path = join(dir, "mcp.json");
    writeFileSync(path, '{ // mine\n "servers": {} }');
    const d = destinationFor({ format: "json", path, rootKey: "servers" }, never);
    expect(() => d.has("mail")).toThrow("not plain JSON");
    expect(() => d.install("mail", json({}), new Map())).toThrow("not plain JSON");
    expect(readFileSync(path, "utf8")).toBe('{ // mine\n "servers": {} }');
  });
});

describe("Codex's TOML", () => {
  it("fills answers with TOML escapes and replaces only the server's tables", () => {
    const path = join(dir, "config.toml");
    writeFileSync(path, 'model = "x"\n\n[mcp_servers.mail]\nurl = "old"\n');
    const d = destinationFor({ format: "toml", path }, never);
    const entry = d.entryOf(conn('[mcp_servers.mail]\nurl = "u"\nbearer = "${T}"\n'))!;
    expect(d.has("mail")).toBe(true);
    d.install("mail", entry, new Map([["T", 'a"b']]));
    expect(readFileSync(path, "utf8")).toBe('model = "x"\n\n[mcp_servers.mail]\nurl = "u"\nbearer = "a\\"b"\n');
  });
});

describe("the claude command", () => {
  it("adds with the answers filled in, previews without them, and says how to run it by hand", () => {
    const calls: string[][] = [];
    const d = destinationFor(
      { format: "command" },
      (args) => (calls.push(args), { status: 0, notFound: false, stderr: "" }),
    );
    const entry = json({ url: "u", headers: { Authorization: "Bearer ${T}" } });
    expect(d.preview("mail", entry, false)[0]).toContain("Bearer ${T}");
    d.install("mail", entry, new Map([["T", "v"]]));
    expect(calls[0]).toEqual([
      "mcp",
      "add-json",
      "mail",
      '{"url":"u","headers":{"Authorization":"Bearer v"}}',
      "--scope",
      "user",
    ]);
    const missing = destinationFor({ format: "command" }, () => ({ status: null, notFound: true, stderr: "" }));
    expect(() => missing.remove("mail")).toThrow("run: claude mcp remove mail --scope user");
  });
});

describe("printed text (Goose)", () => {
  it("writes nothing and shows the entry to paste", () => {
    const path = join(dir, "config.yaml");
    const d = destinationFor({ format: "print", path }, never);
    expect(d.writes).toBe(false);
    expect(d.install("mail", { kind: "text", value: "extensions:\n  mail: {}\n" }, new Map())).toEqual([
      `Add this to ${path}:`,
      "extensions:\n  mail: {}",
    ]);
    expect(() => d.remove("mail")).toThrow("by hand");
  });
});
