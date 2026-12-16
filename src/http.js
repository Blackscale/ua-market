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

async function waitTurn(host, gap = GAP_MS) {
  const now = Date.now();
  const at = Math.max(now, nextSlot.get(host) ?? 0);
  nextSlot.set(host, at + gap);
  if (at > now) await sleep(at - now);
}

// Забыть ответ, который не удалось разобрать, чтобы он не застрял в кэше.
export const forget = (url) => cache.delete(String(url));

// body — отправить POST; gap и ttl — своя пауза и срок кэша; before — вызвать перед настоящим запросом.
export async function getText(url, headers = {}, { body: post, gap, ttl = CACHE_MS, before } = {}) {
  const href = String(url);
  const key = post ? `${href}\n${post}` : href;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.body;
  const host = new URL(href).host;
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

export async function getJson(url) {
  const t = await getText(url);
  try {
    return JSON.parse(t);
  } catch {
    forget(url);
    throw new SourceError(`${new URL(url).host}: вместо JSON пришло что-то другое, формат мог измениться`);
  }
}
