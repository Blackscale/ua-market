import { VERSION } from "./version.js";

const UA = `Mozilla/5.0 (compatible; ua-market-mcp/${VERSION}; personal use)`;
const CACHE_MS = 5 * 60_000;
const GAP_MS = 250; // пауза между стартами запросов к одному хосту
const CACHE_MAX = 40_000_000; // символов: страницы AliExpress весят около мегабайта
let cacheSize = 0;
const cache = new Map();
const nextSlot = new Map();

export class SourceError extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Сайты, которые блокируют IP за частые запросы: держимся ниже их порога.
// Блок не обходим (другие IP, прокси, подделка браузера): при отказе просто ждём.
const policies = new Map();
export function limitHost(host, { gap, jitter = 0, ttl, max, windowMs, cooldownMs, name = host }) {
  policies.set(host, { gap, jitter, ttl, max, windowMs, cooldownMs, name, used: [], blockedUntil: 0 });
}
const mins = (ms) => Math.max(1, Math.ceil(ms / 60_000));
// Сколько запросов осталось в окне и не стоит ли пауза после отказа.
export function hostBudget(host, now = Date.now()) {
  const p = policies.get(host);
  if (!p) return null;
  p.used = p.used.filter((t) => now - t < p.windowMs);
  const wait = p.blockedUntil > now ? p.blockedUntil - now : p.used.length >= p.max ? p.used[0] + p.windowMs - now : 0;
  return { left: p.max - p.used.length, max: p.max, windowMin: mins(p.windowMs), blocked: p.blockedUntil > now, waitMin: wait ? mins(wait) : 0 };
}
function reserve(p, host) {
  const b = hostBudget(host);
  if (b.blocked) throw new SourceError(`${p.name}: сайт недавно отказал (403/429), запросы на паузе ещё ${b.waitMin} мин`);
  if (b.left <= 0) throw new SourceError(`${p.name}: лимит ${p.max} запросов за ${b.windowMin} мин исчерпан, следующий через ${b.waitMin} мин. Так IP не попадёт в блок`);
  p.used.push(Date.now());
}

async function waitTurn(host, gap = GAP_MS) {
  const now = Date.now();
  const at = Math.max(now, nextSlot.get(host) ?? 0);
  nextSlot.set(host, at + gap);
  if (at > now) await sleep(at - now);
}

// Забыть ответ, который не удалось разобрать, чтобы он не застрял в кэше.
export const forget = (url) => cache.delete(String(url));

// body — отправить POST; gap и ttl — своя пауза и срок кэша; before — вызвать перед настоящим запросом.
export async function getText(url, headers = {}, { body: post, gap, ttl, before } = {}) {
  const href = String(url);
  const host = new URL(href).host;
  const policy = policies.get(host);
  ttl ??= policy?.ttl ?? CACHE_MS;
  const key = post ? `${href}\n${post}` : href;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.body;
  if (policy) {
    reserve(policy, host);
    gap ??= policy.gap + Math.round(Math.random() * policy.jitter);
  }
  before?.();
  await waitTurn(host, gap);
  let res, body;
  try {
    res = await fetch(href, {
      ...(post && { method: "POST", body: post }),
      headers: { "User-Agent": UA, "Accept-Language": "uk,ru;q=0.8,en;q=0.6", ...headers },
      signal: AbortSignal.timeout(15_000),
    });
    body = await res.text();
  } catch (e) {
    throw new SourceError(e.name === "TimeoutError" ? `${host}: нет ответа за 15 с` : `${host}: ошибка сети (${e.cause?.code ?? e.message})`);
  }
  // Защиту от ботов не обходим: сообщаем о ней и не повторяем запрос.
  if (res.headers.get("cf-mitigated") === "challenge") throw new SourceError(`${host}: сайт показал проверку на бота, данных нет`);
  // Отказ означает, что порог уже задет: повторы только продлят блок, поэтому ставим паузу.
  if (policy && (res.status === 403 || res.status === 429)) policy.blockedUntil = Date.now() + (res.status === 403 ? policy.cooldownMs : policy.cooldownMs / 2);
  if (res.status === 403) {
    const h = (n) => res.headers.get(n) ?? "-";
    const said = body.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
    console.error(`${host}: 403 | server: ${h("server")} | x-cache: ${h("x-cache")} | тип: ${h("content-type")} | ответ: ${said}`);
    throw new SourceError(`${host}: сайт отказал этому устройству (403), подробности в журнале`);
  }
  if (res.status === 429) throw new SourceError(`${host}: слишком много запросов (429), попробуйте позже`);
  if (!res.ok) throw new SourceError(`${host}: HTTP ${res.status}`);
  cacheSize += body.length;
  if (cacheSize > CACHE_MAX) { cache.clear(); cacheSize = body.length; }
  cache.set(key, { t: Date.now(), body });
  return body;
}

export async function getJson(url, headers, opts) {
  const t = await getText(url, headers, opts);
  try {
    return JSON.parse(t);
  } catch {
    forget(url);
    throw new SourceError(`${new URL(url).host}: вместо JSON пришло что-то другое, формат мог измениться`);
  }
}
