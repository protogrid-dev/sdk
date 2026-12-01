import { describe, expect, it } from "vitest";
import { parseInvocation } from "./args.js";

const refused = (...argv: string[]) => {
  try {
    parseInvocation(argv);
  } catch (e) {
    return { message: (e as Error).message, code: (e as { code?: number }).code };
  }
  throw new Error("accepted");
};

describe("the command line", () => {
  it("reads each command with its own options and defaults", () => {
    expect(parseInvocation(["search", "send", "mail", "--extensions", "skills,apps"])).toEqual({
      command: "search",
      q: "send mail",
      limit: 10,
      extensions: ["skills", "apps"],
    });
    expect(parseInvocation(["add", "io.github.a/b", "-c", "cursor", "-y", "--min-quality", "80"])).toEqual({
      command: "add",
      name: "io.github.a/b",
      options: { client: "cursor", scope: "user", yes: true, prompt: true, minQuality: 80, dryRun: false },
    });
    expect(parseInvocation(["remove", "b", "--client", "codex", "--dry-run"])).toMatchObject({
      options: { dryRun: true },
    });
    expect(parseInvocation(["clients"])).toEqual({ command: "clients" });
  });

  it("refuses an option another command takes, naming the ones this command takes", () => {
    expect(refused("add", "io.github.a/b", "--client", "cursor", "--limit", "5")).toEqual({
      message:
        "--limit does not apply to add; add takes --client (-c), --scope, --yes (-y), --no-prompt, --min-quality, --dry-run",
      code: 2,
    });
    expect(refused("search", "mail", "--yes").message).toBe(
      "--yes does not apply to search; search takes --limit, --extensions",
    );
    expect(refused("clients", "--dry-run").message).toBe(
      "--dry-run does not apply to clients; clients takes no options",
    );
  });

  it("checks values where the command is read", () => {
    expect(refused("search", "x", "--limit", "51").message).toBe("--limit is a whole number from 1 to 50");
    expect(refused("search", "x", "--extensions", "widgets").message).toContain("--extensions takes one or more of");
    expect(refused("add", "a/b", "--client", "cursor", "--min-quality", "x").message).toBe(
      "--min-quality is a whole number from 0 to 100",
    );
    expect(refused("add", "a/b", "--client", "cursor", "--scope", "team").message).toBe(
      '--scope is user or project, not "team"',
    );
    expect(refused("add", "a/b").message).toContain("--client is required");
    expect(refused("remove", "a", "b", "--client", "cursor").message).toContain("give one server name");
    expect(refused("search").message).toContain("search needs some words");
    expect(refused("install", "x").message).toBe('unknown command "install"');
    expect(refused("--client", "cursor", "add", "x").message).toContain("start with a command");
  });

  it("answers help and version anywhere, and help with no arguments as a mistake", () => {
    expect(parseInvocation([])).toEqual({ command: "help", code: 2 });
    expect(parseInvocation(["--help"])).toEqual({ command: "help", code: 0 });
    expect(parseInvocation(["add", "-h"])).toEqual({ command: "help", code: 0 });
    expect(parseInvocation(["-v"])).toEqual({ command: "version" });
  });
});
