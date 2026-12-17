import { getText, forget, SourceError } from "./http.js";
import { ldJson, num, plain } from "./util.js";
import { readSpoolQuery, pickSpools } from "./plastic.js";

const BASE = "https://sunlu3d.com.ua";
const OWN = /^(sunlu|sunlu3d|meta|hs|high|speed|regular|[a-z]{0,2}\d{0,3}a)$/i;
const STATUS = { InStock: "в наличии", PreOrder: "предзаказ", BackOrder: "предзаказ", OutOfStock: "нет в наличии" };

const offer = (p, o = p.offers) => {
  const u = new URL(p.url ?? o.url, BASE);
  const state = String(o.availability ?? "").split("/").pop();
  const name = plain(p.name);
  return {
    source: "SUNLU3D", ref: `sunlu3d:${u.pathname}`, title: /sunlu/i.test(name) ? name : `SUNLU ${name}`, price: num(o.price), currency: "UAH",
    available: state === "InStock", status: STATUS[state] ?? "наличие неизвестно", url: u.href,
    note: [/refill|без котушки/i.test(name) ? "без катушки" : "на катушке", /\bclassic\b/i.test(name) && "матовый"].filter(Boolean).join(", "),
  };
};

export const relevant = (query) => !!readSpoolQuery(query, OWN);

export async function search({ query, min, max, limit }) {
  const want = readSpoolQuery(query, OWN);
  if (!want) return { total: 0, offers: [] };
  // Весь каталог лежит на главной странице в разметке schema.org.
  const list = ldJson(await getText(`${BASE}/`)).filter((x) => x["@type"] === "ItemList").flatMap((x) => x.itemListElement ?? []).map((x) => x.item).filter((p) => p?.offers?.price);
  if (!list.length) { forget(`${BASE}/`); throw new SourceError("SUNLU3D: каталог не разобран, формат сайта мог измениться"); }
  return pickSpools(list.map((p) => offer(p)), want, { min, max, limit });
}

export async function details(path) {
  if (!/^\/filament\/[a-z0-9-]+\/?$/i.test(path)) throw new SourceError("SUNLU3D: это не ссылка на товар");
  const p = ldJson(await getText(BASE + path)).find((x) => x["@type"] === "Product");
  if (!p?.offers) throw new SourceError("SUNLU3D: карточка товара не разобрана");
  const bulk = (p.offers.priceSpecification ?? []).filter((s) => s.eligibleQuantity?.minValue > 1).map((s) => [`Цена от ${s.eligibleQuantity.minValue} шт`, `${s.price} грн`]);
  return {
    ...offer({ ...p, name: p.color && !p.name.includes(p.color) ? `${p.name} (${p.color})` : p.name, url: BASE + path }),
    specs: [...bulk, ...(p.additionalProperty ?? []).map((s) => [s.name, s.value])], description: plain(p.description),
  };
}
