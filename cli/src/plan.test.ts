import { describe, expect, it } from "vitest";
import type { Connection, Gate } from "./api.js";
import { findClient } from "./clients.js";
import type { Entry } from "./destinations.js";
import { gateRules, judgeGate, planInstall } from "./plan.js";

const gate = {
  server: "io.github.acme/mail",
  pass: true,
  failed: [],
  quality: { score: 88, label: "good", flags: [] },
  trust: { score: 70, flags: [] },
  class: "R1",
  owner_verified: true,
} as unknown as Gate;
const conn = (over: Partial<Connection> = {}): Connection =>
  ({
    server: "io.github.acme/mail",
    key: "mail",
    kind: "remote",
    class: "R1",
    content_type: "application/json",
    connection: {},
    secrets: [],
    ...over,
  }) as unknown as Connection;
const entry = (value: Record<string, unknown>): Entry => ({ kind: "json", value });
const cursor = findClient("cursor")!;

describe("the gate", () => {
  it("asks for the default rules, and min_quality only when given", () => {
    expect(gateRules(undefined)).toEqual({
      no_fail: ["tools.hidden_text", "tools.poisoning"],
      exclude_quality_flags: ["known-vulns"],
    });
    expect(gateRules(80).min_quality).toBe(80);
  });

  it("refuses outright on hard rules and asks on the rest", () => {
    const soft = judgeGate({ ...gate, pass: false, failed: [{ rule: "no_fail", detail: "tools.poisoning fails" }] });
    expect(soft).toMatchObject({ refused: false, doubts: ["the checks above failed"] });
    expect(soft.summary).toContain("  ! tools.poisoning fails");
    const hard = judgeGate({
      ...gate,
      pass: false,
      failed: [{ rule: "min_quality", detail: "quality 40 is under 80" }],
    });
    expect(hard.refused).toBe(true);
    expect(judgeGate(gate)).toMatchObject({ refused: false, doubts: [] });
    expect(judgeGate({ ...gate, payment: "declared" }).summary.join("\n")).toContain(
      "charges per call (the server says so)",
    );
  });
});

describe("the install plan", () => {
  const verdict = judgeGate(gate);

  it("sends bundles and Claude Desktop's remote servers elsewhere", () => {
    expect(planInstall({ verdict, gate, conn: conn({ kind: "bundle" }), client: cursor, entry: null })).toMatchObject({
      kind: "elsewhere",
    });
    const desktop = planInstall({
      verdict,
      gate,
      conn: conn(),
      client: findClient("claude-desktop")!,
      entry: entry({ url: "https://mcp.acme.dev" }),
    });
    expect(desktop).toEqual({
      kind: "elsewhere",
      message: expect.stringContaining("Add custom connector, URL https://mcp.acme.dev"),
    });
  });

  it("asks for the placeholders in the entry and names the secrets the client reads from its environment", () => {
    const secrets = [
      { name: "MAIL_TOKEN", where: "header:Authorization" },
      { name: "REGION", where: "env:REGION" },
    ];
    const p = planInstall({
      verdict,
      gate: { ...gate, class: "R2" },
      conn: conn({ secrets }),
      client: cursor,
      entry: entry({ headers: { Authorization: "Bearer ${MAIL_TOKEN}" } }),
    });
    if (p.kind !== "install") throw new Error(p.kind);
    expect(p.ask.map((s) => s.name)).toEqual(["MAIL_TOKEN"]);
    expect(p.fromEnv.map((s) => s.name)).toEqual(["REGION"]);
    expect(p.after).toEqual([
      "Cursor reads REGION from the environment: set it before starting it.",
      "Cursor will open a sign-in page the first time it connects.",
      "Restart Cursor or reload its MCP servers to use it.",
    ]);
  });

  it("joins every reason for a yes, the gate's and Smithery's closed hosting", () => {
    const failed = judgeGate({ ...gate, pass: false, failed: [{ rule: "no_fail", detail: "x" }] });
    const p = planInstall({
      verdict: failed,
      gate,
      conn: conn(),
      client: cursor,
      entry: entry({ url: "https://abc.run.tools/mcp" }),
    });
    if (p.kind !== "install") throw new Error(p.kind);
    expect(p.doubts).toEqual(["the checks above failed", "the address no longer answers"]);
    expect(p.warnings[0]).toContain("Smithery's hosting");
  });

  it("refuses a connection with no entry for the client", () => {
    expect(() => planInstall({ verdict, gate, conn: conn(), client: cursor, entry: null })).toThrow(
      "no entry for this client",
    );
  });
});
