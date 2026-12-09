#!/usr/bin/env node
// Smoke test: starts the built server over stdio with a dummy token and checks
// the handshake plus the tools / prompts / resource-template listings.
// No request is sent to Replicate. Usage: npm run build && npm test
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const EXPECTED_TOOLS = [
  "create_prediction",
  "generate_image",
  "generate_image_variants",
  "generate_multiple_images",
  "generate_svg",
  "get_model_schema",
  "get_prediction",
  "prediction_list",
  "run_model",
  "run_replicate_model",
];
const EXPECTED_PROMPTS = [
  "isometric-diagram",
  "logo",
  "portrait",
  "product-shot",
  "svg-icon",
];

const entry = fileURLToPath(new URL("../build/index.js", import.meta.url));
const child = spawn(process.execPath, [entry], {
  env: { ...process.env, REPLICATE_API_TOKEN: "smoke-test-dummy-token" },
  stdio: ["pipe", "pipe", "inherit"],
});

const pending = new Map();
let buffer = "";
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  }
});

let nextId = 1;
const request = (method, params) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(
      () => reject(new Error(`${method}: no response within 10s`)),
      10_000
    );
    pending.set(id, (msg) => {
      clearTimeout(timer);
      if (msg.error) reject(new Error(`${method}: ${JSON.stringify(msg.error)}`));
      else resolve(msg.result);
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });

const assertSame = (label, actual, expected) => {
  const a = [...actual].sort().join(",");
  if (a !== expected.join(",")) {
    throw new Error(`${label} mismatch.\n  expected: ${expected.join(",")}\n  actual:   ${a}`);
  }
};

try {
  const init = await request("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "smoke-test", version: "0.0.0" },
  });
  child.stdin.write(
    JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n"
  );

  const { tools } = await request("tools/list", {});
  assertSame("tools", tools.map((t) => t.name), EXPECTED_TOOLS);
  for (const tool of tools) {
    if (!tool.description) throw new Error(`${tool.name}: missing description`);
    if (tool.inputSchema?.type !== "object")
      throw new Error(`${tool.name}: inputSchema is not an object schema`);
    if (!tool.annotations) throw new Error(`${tool.name}: missing annotations`);
  }

  const { prompts } = await request("prompts/list", {});
  assertSame("prompts", prompts.map((p) => p.name), EXPECTED_PROMPTS);

  const { resourceTemplates } = await request("resources/templates/list", {});
  if (resourceTemplates.length !== 3)
    throw new Error(`expected 3 resource templates, got ${resourceTemplates.length}`);

  if (process.argv.includes("--dump")) {
    console.log(JSON.stringify({ init, tools, prompts, resourceTemplates }, null, 2));
  } else {
    console.log(
      `ok: ${init.serverInfo.name} v${init.serverInfo.version}, protocol ${init.protocolVersion}, ` +
        `${tools.length} tools, ${prompts.length} prompts, ${resourceTemplates.length} resource templates`
    );
  }
} catch (error) {
  console.error(`smoke test failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  child.kill();
}
