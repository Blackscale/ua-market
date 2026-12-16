const UA = "Mozilla/5.0 (compatible; ua-market-mcp/0.7; personal use)";
const CACHE_MS = 5 * 60_000;
const GAP_MS = 250; // пауза между стартами запросов к одному хосту
const CACHE_MAX = 40_000_000; // символов: страницы AliExpress весят около мегабайта
let cacheSize = 0;
const cache = new Map();
const nextSlot = new Map();

export class SourceError extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitTurn(host) {
  const now = Date.now();
  const at = Math.max(now, nextSlot.get(host) ?? 0);
  nextSlot.set(host, at + GAP_MS);
  if (at > now) await sleep(at - now);
}

// Забыть ответ, который не удалось разобрать, чтобы он не застрял в кэше.
export const forget = (url) => cache.delete(String(url));

export async function getText(url, headers = {}) {
  const key = String(url);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < CACHE_MS) return hit.body;
  const host = new URL(key).host;
  await waitTurn(host);
  let res, body;
  try {
    res = await fetch(key, {
      headers: { "User-Agent": UA, "Accept-Language": "uk,ru;q=0.8,en;q=0.6", ...headers },
      signal: AbortSignal.timeout(15_000),
    });
    body = await res.text();
  } catch (e) {
    throw new SourceError(e.name === "TimeoutError" ? `${host}: нет ответа за 15 с` : `${host}: ошибка сети (${e.cause?.code ?? e.message})`);
  }
  // Защиту от ботов не обходим: сообщаем о ней и не повторяем запрос.
  if (res.headers.get("cf-mitigated") === "challenge") throw new SourceError(`${host}: сайт показал проверку на бота, данных нет`);
  if (res.status === 403) throw new SourceError(`${host}: доступ с этого IP заблокирован (403)`);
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
