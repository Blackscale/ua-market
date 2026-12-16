// Кремчик: отливанты и парфюм у частных продавцов и в самом магазине.
// Правила сайта разрешают просмотр для себя, а копирование — только с согласия администрации.
// Поэтому запросы редкие и по одному, есть дневной предел, каталог целиком не читаем,
// телефоны и другие контакты продавцов не извлекаем.
import { parse } from "node-html-parser";
import { getText, SourceError } from "./http.js";
import { num } from "./util.js";

const BASE = "https://kremchik.ua";
const HOUR = 3600_000;
const DAY_LIMIT = 250;
let day = "", used = 0;
const spend = () => {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; used = 0; }
  if (++used > DAY_LIMIT) throw new SourceError(`Кремчик: исчерпан дневной предел ${DAY_LIMIT} запросов, попробуйте завтра`);
};
// Русская версия страниц; украинскую разбор тоже понимает.
const load = (path, ttl, body) => getText(BASE + path, { "Accept-Language": "ru", ...(body && { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest", Referer: `${BASE}/` }) }, { body, ttl, gap: 1500, before: spend });

export function perfumeId(input) {
  const m = String(input).trim().match(/^(?:kremchik:|https:\/\/kremchik\.ua\/item-)?(\d+)\/?(?:[?#].*)?$/);
  if (!m) throw new SourceError("Кремчик: нужна ссылка вида https://kremchik.ua/item-30783/ или ref из поиска");
  return Number(m[1]);
}

const clean = (s) => String(s ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
const N = "(\\d+(?:[.,]\\d+)?)";

/** Разбирает текст одного частного лота. Сайт отдаёт страницы на русском и украинском. */
export function parseLotText(raw, price) {
  const t = clean(raw);
  const conc = t.match(/(Esprit de parfum|Extrait(?: de parfum)?|Parfum|EDP|EDT|EDC)/i)?.[1] ?? null;
  const tier = t.match(new RegExp(`(?:от|від)\\s*${N}\\s*мл\\.?\\s*(\\d[\\d ]*(?:[.,]\\d+)?)\\s*₴`, "i"));
  const free = t.match(new RegExp(`(?:свободно|вільно)\\s*${N}\\s*мл`, "i"));
  const left = t.match(new RegExp(`(?:Остат\\S*|Залиш\\S*)\\s+[ву]о?\\s+флакон\\S*\\s*${N}\\s*(?:из|з)\\s*${N}\\s*мл`, "i"));
  const base = { concentration: conc, price, promo: /Акци[яі] на (?:витрине|вітрині)/i.test(t) };
  if (left) return { ...base, type: "leftover", ml: num(left[1]), bottleMl: num(left[2]) };
  const group = /Сбор на|Збираю компан/i.test(t);
  if (group || /(?:Распив\s*\/\s*делюсь|Розпив\s*\/\s*ділюс)/i.test(t)) {
    return { ...base, type: group ? "group" : "decant", perMl: price,
      tierFrom: tier ? num(tier[1]) : null, tierPerMl: tier ? num(tier[2]) : null, freeMl: free ? num(free[1]) : null };
  }
  // Готовый объём узнаём только по «<название> N мл» до цены и без признаков цены за мл.
  const head = t.split("₴")[0];
  const fixed = head.match(new RegExp(`^\\P{L}*([\\p{L} ]+?)\\s*${N}\\s*мл`, "iu"));
  if (!fixed || free || tier) return { ...base, type: "unknown", label: clean(head).slice(0, 80), ml: null };
  return { ...base, type: "fixed", label: `${clean(fixed[1])} ${fixed[2]} мл`, ml: num(fixed[2]) };
}

/** Карточка аромата: предложения магазина и частных витрин. */
export function parseItem(html, id) {
  const root = parse(html);
  const name = clean(root.querySelector("h1")?.text) || clean(root.querySelector('meta[property="og:title"]')?.getAttribute("content"));
  const offers = [];
  for (const tr of root.querySelectorAll("#product_post tr[itemprop=offers]")) {
    const price = num(tr.querySelector("[itemprop=price]")?.getAttribute("content"));
    const label = clean(tr.querySelector("[itemprop=name]")?.text);
    const ml = label.match(new RegExp(`${N}\\s*мл`, "i"));
    const inStock = /InStock/.test(tr.querySelector("[itemprop=availability]")?.getAttribute("href") ?? "");
    if (price && inStock) offers.push({ seller: "Кремчик (магазин)", shop: true, type: "fixed", label, ml: ml ? num(ml[1]) : null, price, url: `${BASE}/item-${id}/` });
  }
  for (const div of root.querySelectorAll("#custshopList div[itemprop=offers]")) {
    const price = num(div.querySelector("meta[itemprop=price]")?.getAttribute("content"));
    const inStock = /InStock/.test(div.querySelector("[itemprop=availability]")?.getAttribute("href") ?? "");
    if (!price || !inStock) continue;
    const a = div.querySelector("a");
    const sellerId = div.getAttribute("data-cususerid");
    const seller = clean(a?.querySelector("b")?.text) || `витрина ${sellerId}`;
    offers.push({ seller, sellerId, shop: false, ...parseLotText(div.text, price), url: `${BASE}/customshop-${sellerId}/#${div.getAttribute("id")}` });
  }
  const list = clean(root.querySelector("#custshopList")?.text);
  const announced = num(list.match(/^\P{L}*(?:Предложения с частных|Пропозиції з приватних)\s+\p{L}+\D{0,5}(\d+)/iu)?.[1]);
  return { id, name, url: `${BASE}/item-${id}/`, offers, announced };
}

/** Витрина продавца: только репутация и сделки. Контакты намеренно не читаем. */
export function parseSeller(html) {
  const t = clean(parse(html).text);
  const rep = t.match(/Репутац[иі]я за (?:сделки|угоди):\s*(\d+)%\s*\(\s*(\d+)\s*\/\s*(\d+)\s*\/\s*(\d+)/i);
  return {
    percent: rep ? num(rep[1]) : null, good: rep ? num(rep[2]) : null, neutral: rep ? num(rep[3]) : null, bad: rep ? num(rep[4]) : null,
    deals: num(t.match(/(?:Количество завершенных сделок|Кількість завершених угод)\s*(\d+)/i)?.[1]),
    since: t.match(/Дата (?:регистрации|реєстрації):\s*([\d.]+)/i)?.[1] ?? null,
  };
}

/** Во сколько обойдётся нужный объём у предложения; null — не подходит. */
export function costFor(o, ml) {
  if (o.type === "decant" || o.type === "group") {
    if (o.freeMl != null && o.freeMl < ml) return null;
    const perMl = o.tierFrom != null && ml >= o.tierFrom ? Math.min(o.tierPerMl, o.perMl) : o.perMl;
    return { total: Math.round(perMl * ml * 100) / 100, perMl, ml };
  }
  // Готовый объём: берём, только если он близок к запрошенному.
  if (o.type !== "fixed" && o.type !== "leftover") return null;
  if (!o.ml || o.ml < ml * 0.9 || o.ml > ml * 1.6) return null;
  return { total: o.price, perMl: Math.round((o.price / o.ml) * 100) / 100, ml: o.ml };
}

const norm = (s) => clean(s).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export function rankNames(query, products) {
  const q = norm(query).split(" ").filter(Boolean);
  return products.map((p) => {
    const w = norm(p.name).split(" ");
    const hit = q.filter((x) => w.includes(x) || (x.length > 3 && w.some((y) => y.startsWith(x)))).length;
    const nums = (a) => a.filter((x) => /\d/.test(x)).join();
    return { ...p, all: hit === q.length, extra: w.length - hit, numbersDiffer: nums(w) !== nums(q) };
  }).sort((a, b) => b.all - a.all || a.extra - b.extra || b.cs - a.cs);
}

const uah = (n) => `${Number(n).toLocaleString("ru-RU", { maximumFractionDigits: 2 }).replace(/\u00a0/g, " ")} ₴`;
const TYPE = { decant: "розлив", group: "сбор на распив (отправят после сбора)", leftover: "остаток во флаконе", fixed: "готовый объём" };

async function find(query) {
  const q = query.replace(/['`’]/g, " ").replace(/\s+/g, " ").trim();
  if (q.length < 4) throw new SourceError("Запрос слишком короткий: нужно хотя бы 4 символа.");
  const value = await load("/api/search/product_search.php", 6 * HOUR, JSON.stringify({ query: q, tr: 1, prid: 0, triger: 1 }));
  let d;
  try { d = JSON.parse(value || "[]"); } catch { throw new SourceError("Кремчик ответил в незнакомом формате: возможно, сайт обновился."); }
  if (d.prodlik) return [{ id: Number(d.prodlik), name: "", cs: 0, pr: 0 }];
  return rankNames(q, (d.prod ?? []).map((p) => ({ id: p.pgid, name: p.name, cs: p.cs, pr: p.pr })));
}

const line = (p) => `- ${p.name} | у частников: ${p.cs}${p.pr ? ` | в магазине от ${uah(p.pr)}` : ""} | ref=kremchik:${p.id}`;

export async function searchPerfumes({ query, limit = 15 }) {
  const r = await find(query);
  if (!r.length) return `На Кремчике ничего не нашлось по запросу «${query}». Попробуй бренд и название латиницей.`;
  return [`Найдено: ${r.length}${r.length > limit ? `, показано ${limit}` : ""}`, ...r.slice(0, limit).map(line)].join("\n");
}

export async function perfumePrices({ query, ref, ml = 5, limit = 8, reputation = true }) {
  let id = ref ? perfumeId(ref) : null;
  let alt = [], note = "";
  if (!id) {
    if (!query) throw new SourceError("Нужен query или ref");
    const r = await find(query);
    if (!r.length) return `На Кремчике ничего не нашлось по запросу «${query}». Попробуй бренд и название латиницей.`;
    id = r[0].id; alt = r.slice(1, 6);
    if (!r[0].all) note = "⚠️ Точного совпадения нет, это самый похожий аромат. Проверь название.";
    else if (r[0].numbersDiffer) note = "⚠️ Номер версии в названии отличается от запроса. Проверь, тот ли это аромат.";
  }
  const value = await load(`/item-${id}/`, HOUR / 2);
  const item = parseItem(value, id);
  if (!item.name) throw new SourceError("Не удалось прочитать карточку: возможно, сайт обновился.");
  const priv = item.offers.filter((o) => !o.shop).length;
  if (item.announced && priv < item.announced) note += `${note ? "\n" : ""}⚠️ На странице заявлено ${item.announced} предложений частников, прочитано ${priv}.`;

  const fit = item.offers.map((o) => ({ ...o, cost: costFor(o, ml) })).filter((o) => o.cost).sort((a, b) => a.cost.perMl - b.cost.perMl || a.cost.total - b.cost.total);
  const top = fit.slice(0, limit);
  const rep = new Map();
  if (reputation) for (const s of [...new Set(top.filter((o) => !o.shop).map((o) => o.sellerId))].slice(0, 5)) {
    try { rep.set(s, parseSeller(await load(`/customshop-${s}/`, 24 * HOUR))); } catch { /* цена важнее репутации */ }
  }
  const out = [`# ${item.name}`, `${item.url} | цены не старше получаса`];
  if (note) out.push(note);
  out.push("", `## Лучшие цены за ${ml} мл`);
  if (!top.length) out.push(`Предложений на ${ml} мл сейчас нет.`);
  for (const o of top) {
    const r = rep.get(o.sellerId);
    const bits = [`${uah(o.cost.total)} за ${o.cost.ml} мл (${uah(o.cost.perMl)}/мл)`, o.seller, o.shop ? o.label : o.type === "fixed" ? o.label : TYPE[o.type]];
    if (o.concentration && !bits[2].includes(o.concentration)) bits.push(o.concentration);
    if (o.freeMl != null) bits.push(`свободно ${o.freeMl} мл`);
    if (o.tierFrom != null && o.tierPerMl < o.perMl && ml < o.tierFrom) bits.push(`от ${o.tierFrom} мл по ${uah(o.tierPerMl)}`);
    if (o.promo) bits.push("на витрине акция");
    if (r?.percent != null) bits.push(`репутация ${r.percent}% (+${r.good}/−${r.bad})${r.deals != null ? `, сделок ${r.deals}` : ""}`);
    out.push(`- ${bits.join(" | ")} | ${o.url}`);
  }
  const rest = item.offers.filter((o) => !costFor(o, ml) && (o.type === "fixed" || o.type === "leftover"));
  if (rest.length) {
    out.push("", "## Флаконы, остатки и другие объёмы");
    for (const o of rest.sort((a, b) => a.price / (a.ml || 1e9) - b.price / (b.ml || 1e9)).slice(0, 10))
      out.push(`- ${uah(o.price)} | ${o.type === "leftover" ? `остаток ${o.ml} из ${o.bottleMl} мл` : o.label}${o.ml ? ` (${uah(Math.round(o.price / o.ml))}/мл)` : ""} | ${o.seller} | ${o.url}`);
  }
  const odd = item.offers.filter((o) => o.type === "unknown");
  if (odd.length) out.push("", `## Не удалось разобрать (${odd.length}), смотри сам`, ...odd.slice(0, 5).map((o) => `- ${o.label} | ${uah(o.price)} | ${o.seller} | ${o.url}`));
  if (alt.length) out.push("", "## Похожие названия", ...alt.map(line));
  out.push("", "Доставка и тара в цену не входят. Подлинность у частников сайт не гарантирует, сделка идёт напрямую с продавцом.");
  return out.join("\n");
}
