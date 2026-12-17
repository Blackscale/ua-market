import { getText, forget, SourceError } from "./http.js";
import { ldJson, num, plain } from "./util.js";
import { readSpoolQuery, spoolFit, pickSpools } from "./plastic.js";

const BASE = "https://filament24.com.ua";
const OWN = /^(bambu|bambulab|lab|filament24|ams|pure|rfid|original)$/i;
const MAX_PAGES = 6;

const offer = (v) => {
  const u = new URL(v.url, BASE);
  const ok = /InStock$/.test(v.offers.availability ?? "");
  const refill = /refill|без котушки/i.test(v.name);
  return {
    source: "Filament24", ref: `filament24:${u.pathname}${u.search}${/-R$/.test(v.sku ?? "") ? "&spool=0" : ""}`,
    title: `Bambu Lab ${plain(v.name).replace(/\(Без котушки \(refill\)\)/i, "(без котушки, refill)").replace(/\(З котушкою\)/i, "(з котушкою)")}${/^\d{5}/.test(v.sku ?? "") ? ` ${v.sku.slice(0, 5)}` : ""}`,
    price: num(v.offers.price), currency: "UAH", available: ok, status: ok ? "в наличии" : "нет в наличии", url: u.href, note: refill ? "без катушки" : "на катушке",
  };
};

const group = async (path) => {
  const g = ldJson(await getText(BASE + path)).find((x) => x["@type"] === "ProductGroup" || x["@type"] === "Product");
  const list = (g?.hasVariant ?? (g ? [g] : [])).filter((v) => v.offers?.price);
  if (!list.length) throw new SourceError("Filament24: карточка товара не разобрана");
  return { g, list };
};

export const relevant = (query) => !!readSpoolQuery(query, OWN);

export async function search({ query, min, max, limit }) {
  const want = readSpoolQuery(query, OWN);
  if (!want) return { total: 0, offers: [] };
  const lines = ldJson(await getText(`${BASE}/catalog`)).filter((x) => x["@type"] === "ItemList").flatMap((x) => x.itemListElement ?? []).filter((x) => /\/product\/[a-z0-9-]+$/.test(x.url ?? ""));
  if (!lines.length) { forget(`${BASE}/catalog`); throw new SourceError("Filament24: каталог не разобран, формат сайта мог измениться"); }
  // Сначала отбираем линейки (PLA Wood, PETG Basic…), цвета и вид катушки видны только на их страницах.
  const loose = { ...want, colors: [], refill: false, spool: false };
  const near = lines.map((l) => ({ path: new URL(l.url).pathname, far: spoolFit(l.name, loose) })).filter((l) => l.far != null).sort((a, b) => a.far - b.far).slice(0, MAX_PAGES);
  const got = await Promise.allSettled(near.map((l) => group(l.path)));
  const pages = got.filter((r) => r.status === "fulfilled");
  if (near.length && !pages.length) throw got[0].reason;
  return pickSpools(pages.flatMap((r) => r.value.list).map(offer), want, { min, max, limit });
}

export async function details(id) {
  const u = new URL(id, BASE);
  if (!/^\/(ru\/)?product\/[a-z0-9-]+\/?$/i.test(u.pathname)) throw new SourceError("Filament24: это не ссылка на товар");
  const { g, list } = await group(u.pathname.replace(/^\/ru\//, "/"));
  const color = u.searchParams.get("color");
  const same = color ? list.filter((v) => new URL(v.url, BASE).searchParams.get("color") === color) : list;
  if (!same.length) throw new SourceError("Filament24: такого цвета сейчас нет в продаже");
  const main = same.find((v) => (u.searchParams.get("spool") === "0") === /-R$/.test(v.sku ?? "")) ?? same[0];
  const others = same.filter((v) => v !== main).slice(0, 39).map((v) => { const o = offer(v); return [o.title, `${o.price} грн, ${o.status}`]; });
  return { ...offer(main), specs: others, description: plain(main.description ?? g.description) };
}
