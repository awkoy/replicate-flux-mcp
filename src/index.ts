#!/usr/bin/env node
import { startServer } from "./server/index.js";

try {
  startServer();
} catch (error) {
  console.error(
    "Server initialization error:",
    error instanceof Error ? error.message : String(error)
  );
  process.exit(1);
}
