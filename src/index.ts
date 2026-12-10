#!/usr/bin/env node
import { cliReply, parseCliArgs } from "./cli.js";

const cli = parseCliArgs(process.argv.slice(2));

if (cli.kind === "run") {
  // Imported lazily: loading the server reads REPLICATE_API_TOKEN (and exits
  // without it), which --version / --help must not do.
  import("./server/index.js")
    .then(({ startServer }) => startServer())
    .catch((error: unknown) => {
      console.error(
        "Server initialization error:",
        error instanceof Error ? error.message : String(error)
      );
      process.exit(1);
    });
} else {
  // exitCode rather than process.exit() so a piped stdout is flushed first.
  const reply = cliReply(cli);
  process[reply.stream].write(reply.text);
  process.exitCode = reply.exitCode;
}
