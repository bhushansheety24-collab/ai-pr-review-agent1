import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "pr-agent-test-"));
let server, url;

const freePort = () => new Promise((resolve) => {
  const s = createServer().listen(0, () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});

// Starts the real server with a throwaway key and secret.
before(async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keyPath = join(dir, "key.pem");
  writeFileSync(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }));
  const port = await freePort();
  url = `http://localhost:${port}`;
  server = spawn(process.execPath, [fileURLToPath(new URL("../src/server.js", import.meta.url))], {
    env: { ...process.env, GITHUB_APP_ID: "1", GITHUB_PRIVATE_KEY_PATH: keyPath, GITHUB_WEBHOOK_SECRET: "test-secret", PORT: String(port) },
  });
  await new Promise((resolve, reject) => {
    server.stdout.once("data", resolve);
    server.once("exit", (code) => reject(new Error(`server exited with ${code}`)));
  });
});

after(() => {
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
});

const body = JSON.stringify({ zen: "hi" });
const send = (secret) => fetch(`${url}/webhook`, {
  method: "POST",
  body,
  headers: {
    "content-type": "application/json",
    "x-github-event": "ping",
    "x-github-delivery": "1",
    ...(secret && { "x-hub-signature-256": "sha256=" + createHmac("sha256", secret).update(body).digest("hex") }),
  },
});

test("accepts a correctly signed webhook", async () => {
  assert.equal((await send("test-secret")).status, 202);
});

test("rejects a wrong or missing signature", async () => {
  assert.equal((await send("wrong-secret")).status, 401);
  assert.equal((await send()).status, 401);
});
