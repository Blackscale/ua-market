import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer as http } from "node:http";
import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../src/index.js";
import { announce, createLocalApp, localKey } from "../src/local.js";

const file = join(mkdtempSync(join(tmpdir(), "uam-")), "local.key");
const key = localKey(file);
let srv, url;
before(async () => {
  srv = createLocalApp({ key, createServer }).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  url = `http://127.0.0.1:${srv.address().port}/mcp`;
});
after(() => new Promise((r) => { srv.close(r); srv.closeAllConnections(); }));
const call = (auth, method = "tools/list", params = {}) => fetch(url, {
  method: "POST",
  headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(auth ? { Authorization: auth } : {}) },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
});

test("ключ один и тот же после перезапуска, испорченный заменяется", () => {
  assert.equal(localKey(file), key);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const bad = `${file}2`;
  writeFileSync(bad, "");
  assert.match(localKey(bad), /^[\w-]{43}$/);
});

test("без ключа внутренний вход закрыт", async () => {
  for (const a of [null, "Bearer", "Bearer ", "Bearer x", key, `bearer ${key}x`]) assert.equal((await call(a)).status, 401, String(a));
});

test("с ключом Home Assistant видит инструменты", async () => {
  const init = await (await call(`Bearer ${key}`, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "ha", version: "1" } })).json();
  assert.ok(init.result.capabilities.tools);
  const r = await (await call(`Bearer ${key}`)).json();
  assert.ok(r.result.tools.some((t) => t.name === "search_products"));
  assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${key}` } })).status, 405);
});

test("объявление уходит в Supervisor, отказ виден", async () => {
  let got, status = 200;
  const s = http((req, res) => { let b = ""; req.on("data", (c) => (b += c)).on("end", () => { got = { path: req.url, auth: req.headers.authorization, body: JSON.parse(b) }; res.writeHead(status).end("{}"); }); }).listen(0, "127.0.0.1");
  await new Promise((r) => s.once("listening", r));
  const base = `http://127.0.0.1:${s.address().port}`;
  await announce({ token: "sup", url: "http://app:8100/mcp", key: "k", base });
  assert.deepEqual(got, { path: "/discovery", auth: "Bearer sup", body: { service: "mcp", config: { url: "http://app:8100/mcp", token: "k" } } });
  status = 403;
  await assert.rejects(announce({ token: "sup", url: "u", key: "k", base }), /403/);
  await new Promise((r) => { s.close(r); s.closeAllConnections(); });
});
