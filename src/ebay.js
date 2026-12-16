import { SourceError } from "./http.js";
import { num, plain } from "./util.js";
import { getRates, shippingUsd, dutyAndVat } from "./abroad.js";

// Официальный Browse API. Ключи приходят из защищённых полей настроек расширения.
const API = "https://api.ebay.com";
const SHOPS = {
  usa: ["EBAY_US", "US", "USD", "США"], uk: ["EBAY_GB", "GB", "GBP", "Великобритания"], germany: ["EBAY_DE", "DE", "EUR", "Германия"], poland: ["EBAY_PL", "PL", "PLN", "Польша"],
  italy: ["EBAY_IT", "IT", "EUR", "Италия"], france: ["EBAY_FR", "FR", "EUR", "Франция"], spain: ["EBAY_ES", "ES", "EUR", "Испания"], canada: ["EBAY_CA", "CA", "CAD", "Канада"],
};
export const EBAY_COUNTRIES = Object.keys(SHOPS);
const DIRECT = ["usa", "uk", "germany"];

// Незаполненное поле может прийти пустым или как нераскрытый шаблон ${user_config…}.
const secret = (name) => { const v = (process.env[name] ?? "").trim(); return v && !v.startsWith("${") ? v : null; };
const SETUP = "eBay: не указан ключ. Откройте настройки расширения UA Market в Claude Desktop (Extensions → UA Market → Configure) и заполните поля App ID и Cert ID из раздела Production на developer.ebay.com/my/keys. Присылать ключ в чат не нужно.";

let token = null;
export const resetToken = () => { token = null; };

async function request(url, options) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new SourceError(e.name === "TimeoutError" ? "eBay: нет ответа за 15 с" : "eBay: ошибка сети");
  }
}

async function getToken() {
  if (token && token.until > Date.now()) return token.value;
  const id = secret("EBAY_CLIENT_ID"), cert = secret("EBAY_CLIENT_SECRET");
  if (!id || !cert) throw new SourceError(SETUP);
  if (/-SBX-/i.test(id)) throw new SourceError("eBay: указан тестовый ключ (Sandbox). Нужен ключ из раздела Production");
  const r = await request(`${API}/identity/v1/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${Buffer.from(`${id}:${cert}`).toString("base64")}` },
    body: new URLSearchParams({ grant_type: "client_credentials", scope: `${API}/oauth/api_scope` }).toString(),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new SourceError(`eBay не принял ключ (${r.status}). Проверьте, что App ID и Cert ID скопированы целиком из раздела Production и что там нет надписи «Your Keyset is currently disabled»`);
  token = { value: j.access_token, until: Date.now() + (num(j.expires_in) ?? 7200) * 1000 - 60_000 };
  return token.value;
}

export function toOffer(i) {
  const ship = (i.shippingOptions ?? []).map((s) => ({ cost: num(s.shippingCost?.value), currency: s.shippingCost?.currency })).filter((s) => s.cost != null).sort((a, b) => a.cost - b.cost)[0];
  return {
    id: i.itemId, title: plain(i.title), price: num(i.price?.value), currency: i.price?.currency, ship: ship ?? null,
    condition: i.condition ?? null, from: i.itemLocation?.country ?? null, seller: i.seller?.username ?? null, score: i.seller?.feedbackPercentage, deals: i.seller?.feedbackScore, url: String(i.itemWebUrl ?? "").split("?")[0],
  };
}

async function searchOne({ query, shop, viaNp, min, max, condition, freeShipping, sort, limit, rates }) {
  const [market, cc, currency] = SHOPS[shop];
  const to = viaNp ? cc : "UA";
  const filter = [`deliveryCountry:${to}`];
  if (viaNp) filter.push(`itemLocationCountry:${cc}`);
  if (min != null || max != null) filter.push(`price:[${min != null ? (min / rates(currency)).toFixed(2) : ""}${max != null ? `..${(max / rates(currency)).toFixed(2)}` : ""}]`, `priceCurrency:${currency}`);
  if (condition) filter.push(`conditions:{${condition.toUpperCase()}}`);
  if (freeShipping) filter.push("maxDeliveryCost:0");
  const u = new URL(`${API}/buy/browse/v1/item_summary/search`);
  u.searchParams.set("q", query); u.searchParams.set("limit", String(Math.min(50, limit * 3))); u.searchParams.set("filter", filter.join(","));
  if (sort === "price") u.searchParams.set("sort", "price");
  const ask = async () => request(u, { headers: { Authorization: `Bearer ${await getToken()}`, "X-EBAY-C-MARKETPLACE-ID": market, "X-EBAY-C-ENDUSERCTX": `contextualLocation=${encodeURIComponent(`country=${to}`)}` } });
  let r = await ask();
  if (r.status === 401) { resetToken(); r = await ask(); }
  if (r.status === 429) throw new SourceError("eBay: исчерпан дневной лимит запросов");
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new SourceError(`eBay ${SHOPS[shop][3]}: ошибка ${r.status}${j.errors?.[0]?.message ? ` — ${plain(j.errors[0].message).slice(0, 160)}` : ""}`);
  return { total: num(j.total), offers: (j.itemSummaries ?? []).map(toOffer).filter((o) => o.price != null) };
}

const uah = (n) => `${Math.round(n).toLocaleString("ru-RU").replace(/\u00a0/g, " ")} ₴`;

function line(o, { rates, shop, viaNp, kg }) {
  const goods = o.price * rates(o.currency);
  const ship = o.ship ? o.ship.cost * rates(o.ship.currency ?? o.currency) : null;
  const tax = dutyAndVat(goods, rates("EUR"));
  const np = viaNp && kg ? shippingUsd(shop, kg) * rates("USD") : 0;
  const complete = ship != null && (!viaNp || kg);
  return { total: goods + (ship ?? 0) + np + tax, complete, text: [
    `- ${complete ? `итого около ${uah(goods + ship + np + tax)}` : `товар ${uah(goods)}`} | ${o.title}`, `цена ${o.price} ${o.currency}`,
    ship == null ? "стоимость доставки смотрите в карточке" : ship === 0 ? `доставка ${viaNp ? "до склада" : "в Украину"} бесплатно` : `доставка ${viaNp ? "до склада" : "в Украину"} ${uah(ship)}`,
    np ? `NP Shopping ${uah(np)}` : viaNp && "плюс NP Shopping по весу", tax ? `пошлина и НДС около ${uah(tax)}` : null,
    o.condition, o.from && `из ${o.from}`, o.seller && `продавец ${o.seller}${o.score ? ` (${o.score}% из ${o.deals})` : ""}`, o.url,
  ].filter(Boolean).join(" | ") };
}

export async function searchAbroad({ query, mode = "ukraine", countries, min_price: min, max_price: max, condition, free_shipping: freeShipping = false, weight_kg: kg, sort = "relevance", limit = 6 }) {
  if (min != null && max != null && min > max) throw new SourceError("min_price больше, чем max_price");
  await getToken(); // без ключа сразу подсказываем, что настроить
  const rates = await getRates();
  const viaNp = mode === "np_shopping";
  const shops = [...new Set(countries?.length ? countries : viaNp ? ["usa", "uk", "germany", "poland"] : DIRECT)];
  const res = await Promise.allSettled(shops.map((shop) => searchOne({ query, shop, viaNp, min, max, condition, freeShipping, sort, limit, rates })));
  const seen = new Set();
  const parts = shops.map((shop, i) => {
    const name = `eBay ${SHOPS[shop][3]}`;
    if (res[i].status === "rejected") return `## ${name}: НЕ ОТВЕТИЛ\n${res[i].reason instanceof SourceError ? res[i].reason.message : "внутренняя ошибка"}`;
    // Одно и то же объявление бывает видно на сайтах нескольких стран.
    const rows = res[i].value.offers.filter((o) => !seen.has(o.id) && seen.add(o.id)).map((o) => line(o, { rates, shop, viaNp, kg }));
    if (sort === "price") rows.sort((a, b) => b.complete - a.complete || a.total - b.total);
    return rows.length ? `## ${name}: показано ${Math.min(limit, rows.length)}${res[i].value.total ? `, всего найдено ${res[i].value.total}` : ""}\n${rows.slice(0, limit).map((r) => r.text).join("\n")}` : `## ${name}: ничего подходящего`;
  });
  parts.push(viaNp
    ? `Товары продаются внутри страны и поедут через NP Shopping.${kg ? ` Расчёт для ${kg} кг с упаковкой.` : " Укажите weight_kg, чтобы получить полную цену."} В США к цене может добавиться налог штата.`
    : "Продавцы указали доставку в Украину. Итоговую доставку и налоги покажет оформление заказа.", "Курс НБУ, банк спишет больше на 1–3%.");
  return { text: parts.join("\n\n"), failed: res.every((r) => r.status === "rejected") };
}
