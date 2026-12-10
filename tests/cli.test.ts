import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cliReply, parseCliArgs, usageText } from "../src/cli.js";
import { assertBuilt, runBin } from "./helpers.js";

const require = createRequire(import.meta.url);
const { version } = require("../package.json") as { version: string };

describe("parseCliArgs / cliReply", () => {
  it("runs the server with no arguments", () => {
    expect(parseCliArgs([])).toEqual({ kind: "run" });
  });

  it("refuses an unknown option with exit code 2", () => {
    const reply = cliReply(parseCliArgs(["--verison"]) as { kind: "unknown"; option: string });
    expect(reply.exitCode).toBe(2);
    expect(reply.stream).toBe("stderr");
    expect(reply.text).toContain("Unknown option: --verison");
  });

  it("documents every environment variable the README lists", () => {
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    const vars = new Set(readme.match(/`(REPLICATE_[A-Z_]+)`/g)?.map((v) => v.slice(1, -1)));
    expect(vars.size).toBeGreaterThan(0);
    for (const name of vars) expect(usageText()).toContain(name);
  });
});

describe("built binary flags (no token in the environment)", () => {
  beforeAll(assertBuilt);

  it.each(["--version", "-v"])("%s prints the package version", async (flag) => {
    const { code, stdout, stderr } = await runBin([flag]);
    expect(code).toBe(0);
    expect(stdout).toBe(`${version}\n`);
    expect(stderr).toBe("");
  });

  it.each(["--help", "-h"])("%s prints usage", async (flag) => {
    const { code, stdout } = await runBin([flag]);
    expect(code).toBe(0);
    expect(stdout.startsWith("Usage: replicate-flux-mcp")).toBe(true);
    expect(stdout).toContain("REPLICATE_API_TOKEN");
  });

  it("an unknown option exits 2 without starting the server", async () => {
    const { code, stderr } = await runBin(["--bogus"]);
    expect(code).toBe(2);
    expect(stderr).toContain("Unknown option: --bogus");
  });

  it("starting without a token fails fast with a clear message", async () => {
    const { code, stderr } = await runBin([]);
    expect(code).toBe(1);
    expect(stderr).toContain("REPLICATE_API_TOKEN");
  });
});
