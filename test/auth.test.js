import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkOptions, createApp } from "../src/app.js";
import { allowedRedirect } from "../src/auth.js";

const CB = "https://claude.ai/api/mcp/auth_callback";
const origin = "https://market.test.keenetic.link";
const password = "правильный-пароль-1";
const file = join(mkdtempSync(join(tmpdir(), "uam-")), "logins.json");
let srv, base;
const start = async (pw = password) => {
  srv = createApp({ origin, password: pw, file }).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  base = `http://127.0.0.1:${srv.address().port}`;
};
const stop = () => new Promise((r) => { srv.close(r); srv.closeAllConnections(); });
before(() => start());
after(stop);

const form = (o) => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o), redirect: "manual" });
const json = (o, h = {}) => ({ method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...h }, body: JSON.stringify(o) });
const list = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
const register = (uris = [CB]) => fetch(`${base}/register`, json({ redirect_uris: uris, client_name: "Claude", token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }));
const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const openForm = async (client_id, extra = {}) => {
  const r = await fetch(`${base}/authorize?${new URLSearchParams({ client_id, redirect_uri: CB, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", state: "s<1>", scope: "search", resource: `${origin}/mcp`, ...extra })}`, { redirect: "manual" });
  const html = await r.text();
  return { r, html, id: html.match(/name="id" value="([^"]+)"/)?.[1] };
};
const getCode = async (client_id) => {
  const { id } = await openForm(client_id);
  const r = await fetch(`${base}/login`, form({ id, password }));
  assert.equal(r.status, 303);
  return new URL(r.headers.get("location"));
};
const exchange = (client_id, code, o = {}) => fetch(`${base}/token`, form({ grant_type: "authorization_code", client_id, code, code_verifier: verifier, redirect_uri: CB, resource: `${origin}/mcp`, ...o }));
const refresh = (client_id, refresh_token) => fetch(`${base}/token`, form({ grant_type: "refresh_token", client_id, refresh_token }));
const call = (t) => fetch(`${base}/mcp`, json(list, t ? { Authorization: `Bearer ${t}` } : {}));

test("без входа сервер закрыт и показывает, где войти", async () => {
  for (const t of [null, "x", "undefined", "__proto__"]) {
    const r = await call(t);
    assert.equal(r.status, 401);
    assert.match(r.headers.get("www-authenticate"), /resource_metadata="https:\/\/market\.test\.keenetic\.link\/\.well-known\/oauth-protected-resource\/mcp"/);
  }
  const prm = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
  assert.equal(prm.resource, `${origin}/mcp`);
  const as = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
  assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
  assert.ok(as.token_endpoint_auth_methods_supported.includes("none"));
  assert.equal(as.registration_endpoint, `${origin}/register`);
  assert.equal(new URL(as.issuer).href, new URL(prm.authorization_servers[0]).href);
});

test("код входа отдаётся только в Claude", async () => {
  for (const bad of ["https://evil.example/cb", "https://claude.ai.evil.example/api/mcp/auth_callback", "https://claude.ai/other", "http://192.168.1.5/callback", "javascript:alert(1)", "http://localhost@evil.example/callback"]) {
    assert.equal(allowedRedirect(bad), false, bad);
    if (!bad.startsWith("java")) assert.equal((await register([CB, bad])).status, 400);
  }
  assert.ok(allowedRedirect("http://localhost:3118/callback"));
  const { client_id } = await (await register()).json();
  const { r } = await openForm(client_id, { redirect_uri: "https://evil.example/cb" });
  assert.equal(r.status, 400);
  assert.equal(r.headers.get("location"), null);
});

test("полный вход, вызов инструментов, обновление и отзыв", async () => {
  const { client_id } = await (await register()).json();
  const { html } = await openForm(client_id);
  assert.match(html, /claude\.ai/);
  const to = await getCode(client_id);
  assert.equal(to.origin + to.pathname, CB);
  assert.equal(to.searchParams.get("state"), "s<1>");
  const code = to.searchParams.get("code");
  assert.equal((await exchange(client_id, code, { code_verifier: "x".repeat(43) })).status, 400);
  const other = (await (await register()).json()).client_id;
  assert.equal((await exchange(other, code)).status, 400);
  const t = await (await exchange(client_id, code)).json();
  assert.equal(t.token_type, "Bearer");
  assert.equal((await exchange(client_id, code)).status, 400, "код одноразовый");
  const r = await call(t.access_token);
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).result.tools.map((x) => x.name).sort(), ["abroad_cost", "get_product", "olx_watch_add", "olx_watch_check", "olx_watch_list", "olx_watch_remove", "perfume_prices", "search_abroad", "search_perfumes", "search_products"]);
  assert.equal((await fetch(`${base}/mcp`, { headers: { Authorization: `Bearer ${t.access_token}` } })).status, 405);
  assert.equal((await call(t.refresh_token)).status, 401);
  const t2 = await (await refresh(client_id, t.refresh_token)).json();
  assert.equal((await call(t2.access_token)).status, 200);
  assert.equal((await (await refresh(other, t2.refresh_token)).json()).error, "invalid_grant");
  // В файле нет самих токенов и пароля, читать его может только сервер.
  const saved = readFileSync(file, "utf8");
  for (const s of [t2.access_token, t2.refresh_token, password]) assert.ok(!saved.includes(s));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  // Перезапуск вход не сбрасывает, смена пароля — сбрасывает.
  await stop(); await start();
  assert.equal((await call(t2.access_token)).status, 200);
  await stop(); await start("совсем-другой-пароль");
  assert.equal((await call(t2.access_token)).status, 401);
  assert.equal((await refresh(client_id, t2.refresh_token)).status, 400);
  await stop(); await start();
});

test("подбор пароля останавливается", async () => {
  const { client_id } = await (await register()).json();
  const { id } = await openForm(client_id);
  for (let i = 0; i < 10; i++) assert.equal((await fetch(`${base}/login`, form({ id, password: `нет-${i}` }))).status, 401);
  assert.equal((await fetch(`${base}/login`, form({ id, password }))).status, 429);
  assert.equal((await fetch(`${base}/login`, form({ id: "нет такого", password }))).status, 400);
});

test("чужие регистрации не копятся, огромные запросы отклоняются", async () => {
  await stop(); await start();
  let limited = 0;
  for (let i = 0; i < 25; i++) if ((await register()).status === 429) limited++;
  assert.ok(limited >= 5);
  assert.ok(Object.keys(JSON.parse(readFileSync(file, "utf8")).clients).length <= 50);
  assert.equal((await fetch(`${base}/login`, form({ id: "x".repeat(9000) }))).status, 413);
});

test("настройки проверяются до запуска", () => {
  assert.throws(() => checkOptions({}), /public_url/);
  assert.throws(() => checkOptions({ public_url: "http://a.b", password }), /https/);
  assert.throws(() => checkOptions({ public_url: origin, password: "коротко" }), /12/);
  assert.equal(checkOptions({ public_url: `${origin}/mcp `, password }).origin, origin);
});
