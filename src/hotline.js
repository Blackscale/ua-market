import { parse } from "node-html-parser";
import { getText, SourceError } from "./http.js";
import { ldJson, num, plain, readNuxt, findKey, inRange } from "./util.js";

const BASE = "https://hotline.ua";

const deliveryText = (d) => {
  if (!d) return null;
  if (d.hasFreeDelivery) return "есть бесплатная доставка";
  const pickup = (d.deliveryMethods ?? []).some((m) => /самовив/i.test(m.name ?? ""));
  return pickup ? "доставка платная, есть самовывоз" : "доставка платная";
};

export async function search({ query, min, max, limit }) {
  const u = new URL(`${BASE}/ua/sr/`);
  u.searchParams.set("q", query);
  const root = parse(await getText(u));
  const cards = root.querySelectorAll("div.list-item.list-item--column");
  if (!cards.length && !/результати пошуку/i.test(root.querySelector("title")?.text ?? "")) throw new SourceError("Hotline: формат страницы поиска изменился");
  const offers = cards.map((c) => {
    const a = c.querySelector("a.item-title");
    const href = a?.getAttribute("href");
    if (!href?.startsWith("/ua/")) return null;
    const text = plain(c.querySelector("div.list-item__value")?.text).replace(/\s+/g, " ");
    const m = text.match(/(\d[\d ]*)(?:\s*[–—-]\s*(\d[\d ]*))?\s*₴/);
    return {
      source: "Hotline", ref: `hotline:${href}`, title: plain(a.text), price: num(m?.[1]), maxPrice: num(m?.[2]), currency: "UAH",
      available: !!m, status: m ? null : "нет предложений", shops: num(text.match(/пропозиції\s*\((\d+)\)/)?.[1]) ?? (m ? 1 : 0), url: BASE + href,
    };
  }).filter((o) => o && inRange(o.price, min, max));
  return { total: null, offers: offers.slice(0, limit) };
}

export async function details(path) {
  if (!/^\/ua\/[a-z0-9-]+\/[^/?#]+\/?$/i.test(path)) throw new SourceError("Hotline: это не ссылка на товар");
  const html = await getText(BASE + path);
  const p = ldJson(html).find((x) => x["@type"] === "Product");
  if (!p) throw new SourceError("Hotline: карточка товара не разобрана");
  const edges = findKey(readNuxt(html), "edges", (v) => Array.isArray(v) && v[0]?.node?.firmTitle) ?? [];
  const shopOffers = edges.map(({ node: n }) => ({
    shop: plain(n.firmTitle), price: num(n.price), used: !!num(n.conditionId), condition: n.condition ?? null,
    rating: num(n.firmExtraInfo?.rating), reviews: num(n.firmExtraInfo?.reviewsCountAllPeriod),
    warranty: [n.guaranteeTerm, n.guaranteeTermName].filter(Boolean).join(" ") || null,
    delivery: deliveryText(n.delivery),
    url: n.conversionUrl ? BASE + n.conversionUrl : null,
  })).filter((o) => o.price).sort((a, b) => a.price - b.price);
  return { source: "Hotline", ref: `hotline:${path}`, title: plain(p.name), price: shopOffers[0]?.price ?? num(p.offers?.lowPrice), maxPrice: num(p.offers?.highPrice), currency: "UAH", url: BASE + path, shopOffers, specs: [], description: plain(p.description) };
}
