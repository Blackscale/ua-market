import { getText, forget, SourceError } from "./http.js";
import { ldJson, num, plain, inRange } from "./util.js";

const refOf = (url) => url.match(/\/(m-?\d+|p\d+)-/)?.[1];

function readState(html) {
  const m = html.match(/window\.ApolloCacheState\s*=\s*(\{[\s\S]*?\});\s*window\./);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}
function walk(o, visit) {
  if (!o || typeof o !== "object") return;
  visit(o);
  for (const v of Object.values(o)) walk(v, visit);
}

// Предложение конкретного продавца. Ссылка p<id> ведёт на его страницу: на общей
// странице модели (m<id>) Prom показывает другого продавца, другую цену и даже другой вариант товара.
const fromProduct = (p) => {
  const path = `/ua/p${p.id}-${p.urlText ?? "tovar"}.html`;
  const op = p.company?.opinionStats;
  const ok = p.presence?.isAvailable !== false;
  const price = num(p.discountedPrice ?? p.price);
  return {
    source: "Prom", ref: `prom:${path}`, title: plain(p.name), price, oldPrice: num(p.price) > price ? num(p.price) : null, priceFrom: !!p.priceFrom,
    currency: p.priceCurrency ?? "UAH", available: ok, status: ok ? "в наличии" : "нет в наличии",
    seller: plain(p.company?.name) || null, sellerScore: op?.opinionTotal ? (op.opinionPositivePercent == null ? `всего отзывов: ${op.opinionTotal}` : `${op.opinionPositivePercent}% из ${op.opinionTotal} отзывов`) : op ? "без отзывов" : null,
    url: `https://prom.ua${path}`,
  };
};

export function fromState(html) {
  const seen = new Map();
  walk(readState(html), (o) => {
    if (o.__typename === "ProductItem" && o.product?.name && o.product.id && !seen.has(o.product.id)) seen.set(o.product.id, fromProduct(o.product));
  });
  return [...seen.values()];
}

// Запасной разбор по schema.org: здесь цена конкретного продавца, но ссылка на общую модель.
export const fromLd = (html) =>
  ldJson(html).filter((x) => x["@type"] === "ItemList").flatMap((l) => l.itemListElement ?? [])
    .map((i) => i.item).filter((p) => p?.["@type"] === "Product" && p.url && p.offers)
    .map((p) => ({ ...fromLdProduct(p), note: "общая страница модели: цену и комплектацию проверьте в карточке" }));

const fromLdProduct = (p) => {
  const o = [p.offers].flat()[0] ?? {};
  const out = /OutOfStock/.test(o.availability ?? "");
  return {
    source: "Prom", ref: `prom:${new URL(p.url, "https://prom.ua").pathname}`, title: plain(p.name), price: num(o.price ?? o.lowPrice), currency: o.priceCurrency ?? "UAH",
    available: !out, status: out ? "нет в наличии" : "в наличии", seller: plain(o.seller?.name) || null, url: p.url,
  };
};

async function readList(u) {
  // Изредка приходит неполная страница: переспрашиваем один раз, с паузой.
  for (let attempt = 0; ; attempt++) {
    const html = await getText(u);
    const total = num(html.match(/"total":(\d+)/)?.[1]);
    let items = fromState(html);
    if (!items.length) items = fromLd(html);
    if (items.length) return { total, items };
    if (total === 0) return { total: 0, items: [] };
    forget(u);
    if (attempt) throw new SourceError(`Prom: на странице поиска нет товаров (${Math.round(html.length / 1024)} КБ). Попробуйте позже; если повторяется, изменился формат сайта`);
    await new Promise((r) => setTimeout(r, 1500));
  }
}

export async function search({ query, min, max, sort, limit, freeDelivery }) {
  const u = new URL("https://prom.ua/ua/search");
  u.searchParams.set("search_term", query);
  if (min != null) u.searchParams.set("price_local__gte", String(min));
  if (max != null) u.searchParams.set("price_local__lte", String(max));
  if (sort === "price") u.searchParams.set("sort", "price");
  // У товара нет признака доставки, но он есть у фильтра сайта «Безкоштовна доставка зі Smart».
  const s = new URL(u);
  s.searchParams.set("binary_filters", "delivery_subscription");
  const [all, smart] = await Promise.allSettled([freeDelivery ? null : readList(u), readList(s)]);
  const main = freeDelivery ? smart : all;
  if (main.status === "rejected") throw main.reason;
  const ids = new Set(smart.status === "fulfilled" ? smart.value.items.map((o) => o.ref) : []);
  const offers = main.value.items.filter((o) => inRange(o.price, min, max)).map((o) => ({ ...o, smart: ids.has(o.ref) }));
  return { total: main.value.total, offers: offers.slice(0, limit) };
}

export async function details(path) {
  const id = refOf(path);
  if (!id) throw new SourceError("Prom: это не ссылка на товар");
  const url = `https://prom.ua${path}`;
  let product = null, ld;
  for (let attempt = 0; ; attempt++) {
    const html = await getText(url);
    walk(readState(html), (o) => {
      if (o.__typename !== "Product" || !o.name || o.discountedPrice === undefined) return;
      if (!product || `p${o.id}` === id) product = o;
    });
    ld = ldJson(html).find((x) => x["@type"] === "Product");
    if (product || ld) break;
    forget(url);
    if (attempt) throw new SourceError("Prom: карточка товара не разобрана, откройте ссылку в браузере");
    await new Promise((r) => setTimeout(r, 1500));
  }
  const base = product ? { ...fromProduct(product), ref: `prom:${path}`, url: `https://prom.ua${path}` } : fromLdProduct({ ...ld, url: `https://prom.ua${path}` });
  return {
    ...base, seller: base.seller ?? (plain(ld?.offers?.seller?.name) || null), rating: num(ld?.aggregateRating?.ratingValue), reviews: num(ld?.aggregateRating?.reviewCount),
    note: id[0] === "m" ? "это общая страница модели: у других продавцов цена и комплектация отличаются" : null,
    specs: (ld?.additionalProperty ?? []).map((a) => [a.name, a.value]), description: plain(ld?.description),
  };
}
