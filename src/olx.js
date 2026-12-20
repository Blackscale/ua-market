import { getJson, limitHost, SourceError } from "./http.js";
import { plain, num, inRange } from "./util.js";

export const HOST = "www.olx.ua";
const API = `https://${HOST}/api/v1/offers/`;
// По наблюдениям автора olx-ua-mcp (декабрь 2026), 15–20 частых запросов за 30 минут
// дают блок IP примерно на 30 минут. Держимся с запасом ниже: не больше 12 за 30 минут,
// 3–4 с между запросами, ответы помним 10 минут, после отказа молчим 35 минут.
export const LIMITS = { gap: 3000, jitter: 1000, ttl: 10 * 60_000, max: 12, windowMs: 30 * 60_000, cooldownMs: 35 * 60_000, name: "OLX" };
limitHost(HOST, LIMITS);
const param = (i, key) => (i.params ?? []).find((p) => p.key === key)?.value;
const label = (v) => (v && typeof v === "object" ? v.label ?? v.value ?? v.key : v);

const toOffer = (i) => {
  const p = param(i, "price");
  const st = param(i, "state")?.key;
  return {
    source: "OLX", ref: `olx:${i.id}`, title: plain(i.title),
    price: num(p?.value) || null, currency: p?.currency ?? "UAH", available: true, // 0 — обмен или «даром»
    condition: st === "used" ? "б/у" : st === "new" ? "новое" : null,
    place: i.location?.city?.name ?? i.location?.region?.name ?? null,
    date: (i.last_refresh_time ?? i.created_time ?? "").slice(0, 10) || null,
    url: i.url,
  };
};

// newest — сначала свежие: так новое объявление не потеряется за первыми 40.
export async function search({ query, min, max, condition, limit, newest }) {
  const u = new URL(API);
  const set = (k, v) => v != null && u.searchParams.set(k, String(v));
  set("query", query); set("offset", 0); set("limit", 40);
  set("filter_float_price:from", min); set("filter_float_price:to", max);
  set("filter_enum_state", condition);
  if (newest) set("sort_by", "created_time:desc");
  const d = await getJson(u);
  if (!Array.isArray(d.data)) throw new SourceError("OLX: формат ответа изменился");
  const seen = new Set();
  // Цену в валюте не сверяем с границами в гривнах: сервер OLX уже отфильтровал.
  const offers = d.data.map(toOffer).filter((o) => !seen.has(o.ref) && seen.add(o.ref) && (o.currency !== "UAH" || inRange(o.price, min, max)));
  return { total: num(d.metadata?.visible_total_count ?? d.metadata?.total_elements), offers: offers.slice(0, limit) };
}

export async function details(id) {
  if (!/^\d+$/.test(id)) throw new SourceError("OLX: нужен ref вида olx:123456 из результатов поиска");
  const i = (await getJson(`${API}${id}/`)).data;
  if (!i?.id) throw new SourceError("OLX: объявление не найдено");
  return {
    ...toOffer(i), seller: i.user?.name ?? null,
    specs: (i.params ?? []).filter((p) => p.key !== "price").map((p) => [p.name, label(p.value)]),
    description: plain(i.description),
  };
}
