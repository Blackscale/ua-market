// Вход для одного владельца: OAuth с PKCE, вместо аккаунта — пароль из настроек приложения.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { InvalidClientMetadataError, InvalidGrantError, InvalidTokenError, TooManyRequestsError } from "@modelcontextprotocol/sdk/server/auth/errors.js";

const ACCESS_S = 3600;
const REFRESH_S = 60 * 86400;
const CODE_S = 60;
const FORM_S = 600;
const GRACE_S = 60; // старый refresh-токен живёт ещё минуту: ответ мог не дойти
const MAX_CLIENTS = 50;
const MAX_FORMS = 200;
const FAILS = 10;
const FAIL_WINDOW_S = 900;

const now = () => Math.floor(Date.now() / 1000);
const token = () => randomBytes(32).toString("base64url");
const sha = (s) => createHash("sha256").update(s).digest("hex");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Код входа уходит только в Claude: облачный адрес или Claude Code на своём же компьютере.
export function allowedRedirect(uri) {
  if (uri === "https://claude.ai/api/mcp/auth_callback" || uri === "https://claude.com/api/mcp/auth_callback") return true;
  try {
    const u = new URL(uri);
    return u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname) && u.pathname === "/callback" && !u.username;
  } catch { return false; }
}

const page = (body, name) => `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Вход в ${esc(name)}</title><style>
:root{color-scheme:light dark}body{font:17px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:Canvas;color:CanvasText}
main{width:min(22rem,calc(100vw - 3rem))}h1{font-size:1.4rem;margin:0 0 .5rem}label{display:block;margin:1.25rem 0 .35rem;font-weight:600}
input{box-sizing:border-box;width:100%;font:inherit;padding:.7rem;border:1px solid GrayText;border-radius:8px}
button{width:100%;margin-top:1rem;font:inherit;font-weight:600;padding:.75rem;border:0;border-radius:8px;background:#1f5fbf;color:#fff;cursor:pointer}
:focus-visible{outline:3px solid #6ea8ff;outline-offset:2px}.err{color:#c62828}@media(prefers-color-scheme:dark){.err{color:#ff8a80}}</style></head><body><main>${body}</main></body></html>`;

export class OwnerAuth {
  #codes = new Map();
  #forms = new Map();
  #fails = [];
  #salt; #hash; #file; #state;

  constructor({ password, file, resource, name = "UA Market", asks = "доступ к поиску по магазинам", scope = "search" }) {
    this.resource = resource;
    this.name = name; this.asks = asks; this.scope = scope;
    this.#file = file;
    let saved = null;
    try { saved = JSON.parse(readFileSync(file, "utf8")); } catch (e) { if (e.code !== "ENOENT") console.error(`Список входов не прочитан, начинаю новый: ${e.message}`); }
    this.#salt = saved?.salt ?? randomBytes(16).toString("hex");
    this.#hash = scryptSync(password, this.#salt, 32);
    const mark = sha(this.#hash);
    // Сменили пароль или адрес — все прежние входы недействительны.
    this.#state = saved?.mark === mark && saved?.resource === resource ? saved : { salt: this.#salt, mark, resource, clients: {}, access: {}, refresh: {} };
    this.#save();
  }

  #save() {
    const t = now();
    const s = this.#state;
    for (const kind of ["access", "refresh"]) for (const [k, v] of Object.entries(s[kind])) if (v.exp < t) delete s[kind][k];
    const tmp = `${this.#file}.tmp`;
    writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 });
    renameSync(tmp, this.#file);
  }

  clientsStore = {
    getClient: (id) => (Object.hasOwn(this.#state.clients, id) ? this.#state.clients[id] : undefined),
    registerClient: (c) => {
      if (!c.redirect_uris?.length || !c.redirect_uris.every(allowedRedirect)) throw new InvalidClientMetadataError("Этот сервер принимает входы только из Claude");
      const all = this.#state.clients;
      const busy = new Set(Object.values(this.#state.refresh).map((r) => r.client));
      // Чужие регистрации ничего не дают без пароля, но и копиться не должны.
      const idle = Object.values(all).filter((x) => !busy.has(x.client_id)).sort((a, b) => a.client_id_issued_at - b.client_id_issued_at);
      while (Object.keys(all).length >= MAX_CLIENTS && idle.length) delete all[idle.shift().client_id];
      if (Object.keys(all).length >= MAX_CLIENTS) throw new TooManyRequestsError("Слишком много подключений");
      const { client_id, client_id_issued_at, client_secret, client_secret_expires_at, redirect_uris, token_endpoint_auth_method, grant_types, response_types } = c;
      const kept = { client_id, client_id_issued_at, client_secret, client_secret_expires_at, redirect_uris: redirect_uris.slice(0, 5), token_endpoint_auth_method, grant_types, response_types, client_name: String(c.client_name ?? "Claude").slice(0, 60) };
      all[client_id] = kept;
      this.#save();
      return kept;
    },
  };

  #form(res, id, f, error, status = 200) {
    const host = new URL(f.params.redirectUri).hostname;
    const local = host !== "claude.ai" && host !== "claude.com";
    res.status(status).set({
      "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    }).type("html").send(page(`<h1>${esc(this.name)}</h1><p>Claude просит ${esc(this.asks)}. После входа вы вернётесь на <b>${esc(host)}</b>.</p>
${local ? "<p class=err>Это вход из программы на вашем компьютере. Продолжайте, только если вы сами её подключаете.</p>" : ""}
<form method="post" action="login"><input type="hidden" name="id" value="${esc(id)}"><label for="p">Пароль из настроек приложения</label>
<input id="p" name="password" type="password" autocomplete="current-password" required autofocus ${error ? 'aria-describedby="e" aria-invalid="true"' : ""}>
${error ? `<p id="e" class="err" role="alert">${esc(error)}</p>` : ""}<button>Разрешить доступ</button></form>`, this.name));
  }

  async authorize(client, params, res) {
    const t = now();
    for (const [k, v] of this.#forms) if (v.exp < t) this.#forms.delete(k);
    while (this.#forms.size >= MAX_FORMS) this.#forms.delete(this.#forms.keys().next().value);
    const id = token();
    const f = { client: client.client_id, params, exp: t + FORM_S };
    this.#forms.set(id, f);
    this.#form(res, id, f);
  }

  login = (req, res) => {
    const id = String(req.body?.id ?? "");
    const f = this.#forms.get(id);
    if (!f || f.exp < now()) return res.status(400).type("html").send(page("<h1>Страница устарела</h1><p>Вернитесь в Claude и нажмите «Подключить» ещё раз.</p>", this.name));
    this.#fails = this.#fails.filter((t) => t > now() - FAIL_WINDOW_S);
    if (this.#fails.length >= FAILS) return this.#form(res, id, f, "Слишком много неверных попыток. Подождите 15 минут.", 429);
    const given = scryptSync(String(req.body?.password ?? "").slice(0, 200), this.#salt, 32);
    if (!timingSafeEqual(given, this.#hash)) {
      this.#fails.push(now());
      console.error("Вход: неверный пароль");
      return this.#form(res, id, f, `Пароль не подошёл. Проверьте его в настройках приложения ${this.name}.`, 401);
    }
    this.#forms.delete(id);
    const code = token();
    this.#codes.set(sha(code), { ...f, exp: now() + CODE_S });
    const to = new URL(f.params.redirectUri);
    to.searchParams.set("code", code);
    if (f.params.state !== undefined) to.searchParams.set("state", f.params.state);
    console.error("Вход: доступ выдан");
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }).redirect(303, to.href);
  };

  #code(client, code) {
    const c = this.#codes.get(sha(code));
    if (!c || c.exp < now() || c.client !== client.client_id) throw new InvalidGrantError("Код входа недействителен");
    return c;
  }

  async challengeForAuthorizationCode(client, code) { return this.#code(client, code).params.codeChallenge; }

  #checkResource(resource) {
    if (resource && resource.href.replace(/\/$/, "") !== this.resource) throw new InvalidGrantError("Токен запрошен для другого сервера");
  }

  #issue(client) {
    const access_token = token(), refresh_token = token(), t = now();
    this.#state.access[sha(access_token)] = { client, exp: t + ACCESS_S };
    this.#state.refresh[sha(refresh_token)] = { client, exp: t + REFRESH_S };
    this.#save();
    return { access_token, token_type: "Bearer", expires_in: ACCESS_S, refresh_token, scope: this.scope };
  }

  async exchangeAuthorizationCode(client, code, _verifier, redirectUri, resource) {
    const c = this.#code(client, code);
    this.#codes.delete(sha(code));
    if (redirectUri !== undefined && redirectUri !== c.params.redirectUri) throw new InvalidGrantError("Адрес возврата не совпал");
    this.#checkResource(resource ?? c.params.resource);
    return this.#issue(client.client_id);
  }

  async exchangeRefreshToken(client, refresh, _scopes, resource) {
    const r = this.#state.refresh[sha(refresh)];
    if (!r || r.exp < now() || r.client !== client.client_id) throw new InvalidGrantError("Нужно войти заново");
    this.#checkResource(resource);
    r.exp = Math.min(r.exp, now() + GRACE_S);
    return this.#issue(client.client_id);
  }

  async verifyAccessToken(t) {
    const a = this.#state.access[sha(t)];
    if (!a || a.exp < now()) throw new InvalidTokenError("Token is invalid or expired");
    return { token: t, clientId: a.client, scopes: [this.scope], expiresAt: a.exp, resource: new URL(this.resource) };
  }

  async revokeToken(client, { token: t }) {
    for (const kind of ["access", "refresh"]) if (this.#state[kind][sha(t)]?.client === client.client_id) delete this.#state[kind][sha(t)];
    this.#save();
  }
}
