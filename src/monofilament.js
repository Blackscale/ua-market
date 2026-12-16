import { parse } from "node-html-parser";
import { getText, SourceError } from "./http.js";
import { num, plain, inRange } from "./util.js";
import { readPlasticQuery, fits, withPerKg } from "./plastic.js";

const BASE = "https://monofilament.com.ua";
const STD = "/ua/products/standartnye-materialy";
const ENG = "/ua/products/inzhinernye-plastiki";
// Поиск по сайту закрыт в robots.txt, поэтому читаем открытые страницы каталога.
const CATALOG = { pla: `${STD}/pla`, petg: `${STD}/copet`, pctg: `${STD}/pctg1`, silk: `${STD}/silk`, abs: `${STD}/abs`, hips: `${STD}/hips`, tpu: `${ENG}/tpu`, asa: `${ENG}/asa` };
const MAX_PAGES = 6;
const uah = (s) => num(String(s ?? "").match(/(\d[\d\s\u00a0]*(?:[.,]\d+)?)\s*грн/)?.[1]);
const clean = (s) => plain(s).replace(/\s+/g, " ");

const offer = ({ title, price, oldPrice, available, url, rating, reviews }) => {
  const u = new URL(url, BASE);
  return withPerKg({
    source: "MonoFilament", ref: `monofilament:${u.pathname}`, title, price, oldPrice: oldPrice > price ? oldPrice : null, currency: "UAH",
    available, status: available ? "в наличии" : "нет в наличии", rating: num(rating), reviews: num(reviews), url: u.href,
  });
};

function readCard(card) {
  const a = card.querySelector("h4 a");
  const price = card.querySelector(".price");
  if (!a || !price) return [];
  const pills = card.querySelectorAll(".mfil-catalog-variant-pill");
  const active = pills.find((p) => p.classList.contains("active"));
  const name = clean(a.text);
  const o = offer({
    title: [name, active && clean(active.text)].filter(Boolean).join(", "), url: a.getAttribute("href"),
    price: uah(price.querySelector(".price-new")?.text ?? price.text), oldPrice: uah(price.querySelector(".price-old")?.text),
    available: active ? !active.classList.contains("out-of-stock") : !card.querySelector(".mfil-catalog-card__buy--notify:not([hidden])"),
    rating: card.querySelector(".mfil-catalog-rating-score")?.text, reviews: card.querySelector(".mfil-catalog-rating-count")?.text.replace(/[()]/g, ""),
  });
  const others = pills.filter((p) => p !== active).map((p) => ({ name: `${name}, ${clean(p.text)}`, url: p.getAttribute("href"), available: !p.classList.contains("out-of-stock") }));
  return [{ offer: o, others }];
}

export const relevant = (query) => !!readPlasticQuery(query);

export async function search({ query, min, max, limit }) {
  const want = readPlasticQuery(query);
  if (!want) return { total: 0, offers: [] };
  const paths = want.material ? [CATALOG[want.material]].filter(Boolean) : [CATALOG.pla, CATALOG.petg];
  const read = async (path, page) => {
    const root = parse(await getText(`${BASE}${path}${page > 1 ? `/?page=${page}` : ""}`));
    const cards = root.querySelectorAll(".mfil-catalog-card");
    if (!cards.length) throw new SourceError("MonoFilament: формат каталога изменился");
    const last = Math.max(1, ...root.querySelectorAll("a").map((a) => Number(a.getAttribute("href")?.match(/[?&]page=(\d+)/)?.[1] ?? 1)));
    return { last, cards: cards.flatMap(readCard) };
  };
  const all = (await Promise.all(paths.map(async (path) => {
    const first = await read(path, 1);
    const rest = await Promise.all(Array.from({ length: Math.min(first.last, MAX_PAGES) - 1 }, (_, i) => read(path, i + 2)));
    return [first, ...rest].flatMap((p) => p.cards);
  }))).flat();
  // В каталоге «silk» и «petg» названия бывают без слова-материала, поэтому материал задан разделом.
  const loose = { ...want, material: null };
  const picked = all.filter(({ offer: o }) => fits(o.title, loose));
  // Показанный вес закончился, а другой есть: цену другого веса берём из его карточки.
  const extra = picked.filter((c) => !c.offer.available).flatMap((c) => c.others.filter((v) => v.available)).slice(0, 6);
  const more = (await Promise.allSettled(extra.map((v) => details(new URL(v.url, BASE).pathname)))).flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const seen = new Set();
  const offers = [...picked.map((c) => c.offer), ...more.map(({ specs, description, ...o }) => o)]
    .filter((o) => !seen.has(o.ref) && seen.add(o.ref) && inRange(o.price, min, max))
    .sort((a, b) => b.available - a.available);
  return { total: offers.length, offers: offers.slice(0, limit) };
}

export async function details(path) {
  if (!/^\/ua\/products(\/[a-z0-9-]+){2,5}\/?$/i.test(path)) throw new SourceError("MonoFilament: это не ссылка на товар");
  const root = parse(await getText(BASE + path));
  const h1 = root.querySelector("h1");
  const price = root.querySelector('[itemprop="price"]')?.getAttribute("content");
  if (!h1 || !price) throw new SourceError("MonoFilament: карточка товара не разобрана");
  const specs = root.querySelectorAll("table.table-bordered tr").map((tr) => tr.querySelectorAll("td").map((td) => clean(td.text))).filter((r) => r.length === 2);
  const spec = (re) => specs.find(([k]) => re.test(k))?.[1];
  return {
    ...offer({
      title: [clean(h1.text), [spec(/Діаметр/i), spec(/Вага/i)].filter(Boolean).join(" / ")].filter(Boolean).join(", "), url: BASE + path, price: num(price),
      oldPrice: uah(root.querySelector(".mfil-pdp-mobile-info__price--old")?.text),
      available: /InStock/i.test(root.querySelector('[itemprop="availability"]')?.getAttribute("href") ?? root.querySelector('[itemprop="availability"]')?.getAttribute("content") ?? ""),
    }),
    specs, description: plain(root.querySelector("#tab-description")?.innerHTML),
  };
}
