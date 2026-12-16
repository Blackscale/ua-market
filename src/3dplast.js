import { parse } from "node-html-parser";
import { getText, SourceError } from "./http.js";
import { num, plain, inRange } from "./util.js";
import { readPlasticQuery, fits, withPerKg } from "./plastic.js";

const BASE = "https://3dplast.ua";
const MAX_PAGES = 5;
const uah = (s) => num(String(s ?? "").match(/(\d[\d\s\u00a0]*(?:[.,]\d+)?)\s*грн/)?.[1]);
const inStock = (s) => !/нема/i.test(s ?? "");
const clean = (s) => plain(s).replace(/\s+/g, " ");

const offer = ({ title, price, oldPrice, stock, url }) => {
  const u = new URL(url, BASE);
  return withPerKg({
    source: "3Dplast", ref: `3dplast:${u.pathname}${u.search}`, title, price, oldPrice: oldPrice > price ? oldPrice : null, currency: "UAH",
    available: inStock(stock), status: inStock(stock) ? "в наличии" : "нет в наличии", url: u.href,
  });
};

export const relevant = (query) => !!readPlasticQuery(query);

export async function search({ query, min, max, limit }) {
  const want = readPlasticQuery(query);
  if (!want) return { total: 0, offers: [] };
  const words = [want.material ?? "філамент", want.colors.length === 1 ? want.colors[0][2] : ""].join(" ").trim();
  const url = (page) => {
    const u = new URL(`${BASE}/index.php?route=product/search`);
    u.searchParams.set("search", words);
    if (page > 1) u.searchParams.set("page", page);
    return u;
  };
  const read = async (page) => {
    const root = parse(await getText(url(page)));
    const last = Math.max(1, ...root.querySelectorAll("a").map((a) => Number(a.getAttribute("href")?.match(/[?&]page=(\d+)/)?.[1] ?? 1)));
    const cards = root.querySelectorAll("a.item-title").map((a) => {
      const box = a.closest(".item");
      return offer({
        title: clean(a.text), url: a.getAttribute("href").replace(/&amp;/g, "&"),
        price: uah(box?.querySelector(".price-new")?.text ?? box?.querySelector(".item-price")?.text),
        oldPrice: uah(box?.querySelector(".price-old")?.text), stock: box?.querySelector(".item-stock")?.text,
      });
    });
    if (!cards.length && !/Пошук/i.test(root.querySelector("title")?.text ?? "")) throw new SourceError("3Dplast: формат страницы поиска изменился");
    return { last, cards };
  };
  const first = await read(1);
  const rest = await Promise.all(Array.from({ length: Math.min(first.last, MAX_PAGES) - 1 }, (_, i) => read(i + 2)));
  const seen = new Set();
  const offers = [first, ...rest].flatMap((p) => p.cards)
    .filter((o) => !seen.has(o.title) && seen.add(o.title) && fits(o.title, want) && inRange(o.price, min, max))
    .sort((a, b) => b.available - a.available);
  return { total: offers.length, offers: offers.slice(0, limit) };
}

export async function details(path) {
  if (!/^\/[a-z0-9-]+\/[a-z0-9-]+\/?$/i.test(path) && !/^\/index\.php\?route=product(\/|%2F)product(&(path|product_id)=[\d_]+)+$/i.test(path)) throw new SourceError("3Dplast: это не ссылка на товар");
  const root = parse(await getText(BASE + path));
  const box = root.querySelector(".single-wrap__meta--price");
  const h1 = root.querySelector("h1");
  if (!box || !h1) throw new SourceError("3Dplast: карточка товара не разобрана");
  root.querySelectorAll("style,script").forEach((x) => x.remove());
  const bulk = root.querySelectorAll(".wholesale-price-item").map((x) => ["Опт", clean(x.text)]);
  return {
    ...offer({
      title: clean(h1.text), url: BASE + path, price: uah(box.querySelector(".price-special-row")?.text ?? box.text),
      oldPrice: uah(box.querySelector(".price-old-row")?.text), stock: root.querySelector(".single-wrap__meta--stock")?.text,
    }),
    specs: bulk, description: plain(root.querySelector(".single-wrap__content--description")?.innerHTML),
  };
}
