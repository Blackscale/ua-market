import { getText, SourceError } from "./http.js";
import { ldJson, num, plain, readNuxt, findKey, inRange } from "./util.js";

const BASE = "https://hotline.ua";

const deliveryText = (d) => {
  if (!d) return null;
  if (d.hasFreeDelivery) return "есть бесплатная доставка";
  const pickup = (d.deliveryMethods ?? []).some((m) => /самовив/i.test(m.name ?? ""));
  return pickup ? "доставка платная, есть самовывоз" : "доставка платная";
};

// Слова о характеристиках: в названиях на Hotline их обычно нет, и поиск по ним уводит в сторону.
const SPEC = /^(?:nvme|pcie|pci-e|m\.?2|sata(?:3|iii)?|2230|2242|2260|2280|2\.5|gen\d|x4)$/i;
const words = (q) => q.trim().split(/\s+/);

// Для SSD у Hotline есть готовые фильтры категории: полнее поиска по словам.
const SSD = "/ua/computer/diski-ssd/";
const SIZES = [[3840, 4096, 629475], [1920, 2048, 578289], [960, 1050, 66705], [480, 525, 66703], [240, 280, 30069], [120, 128, 30067]];
const PCIE = [19934740, 619041, 389297];
export function ssdPath(query) {
  const q = query.toLowerCase().replace(/,/g, ".").replace(/(\d)\s+(tb|gb|тб|гб)(?=\s|$)/g, "$1$2");
  const rest = words(q).filter((w) => !SPEC.test(w) && !/^(?:ssd|диск|накопичувач|накопитель|для|ноутбука|внутрішній|внутренний|\d+(?:\.\d+)?(?:tb|gb|тб|гб))$/.test(w));
  if (!/(?:^|\s)(?:ssd|nvme)(?:\s|$)/.test(q) || rest.length) return null; // есть марка или модель — обычный поиск точнее
  const m = q.match(/(?:^|\s)(\d+(?:\.\d+)?)(tb|тб|gb|гб)(?=\s|$)/);
  if (!m) return null;
  const gb = Number(m[1]) * (/^[tт]/.test(m[2]) ? 1000 : 1);
  const size = SIZES.find(([from, to]) => gb >= from && gb <= to)?.[2];
  if (!size) return null;
  const m2 = /(?:^|\s)m\.?2(?:\s|$)|22[348]0/.test(q), nvme = /nvme|pci-?e/.test(q), sata = /sata/.test(q);
  const plug = nvme ? PCIE : m2 && sata ? [74675] : m2 ? [...PCIE, 74675] : sata || /(?:^|\s)2\.5(?:\s|$)/.test(q) ? [9376] : [];
  const short = { 2230: 375991, 2242: 375992, 2280: 375994 }[q.match(/22(?:30|42|80)/)?.[0]];
  return `${SSD}${[size, ...plug, short].filter(Boolean).join("-")}/`;
}

const fromState = (p) => {
  const spec = (p.techShortSpecificationsList ?? []).map((x) => plain(x.value)).filter(Boolean);
  const title = plain(`${p.vendor?.title ?? ""} ${p.title}`.trim());
  return {
    source: "Hotline", ref: `hotline:/ua${p.url}`, title, about: `${title} ${spec.join(" ")}`,
    note: spec.find((x) => /^(?:M\.2|SATA|mSATA|USB|U\.\d|Thunderbolt|PCI)/i.test(x)) ?? null,
    price: num(p.minPrice) || null, maxPrice: num(p.maxPrice) || null, currency: "UAH",
    available: !!num(p.minPrice), status: num(p.minPrice) ? null : "нет предложений", shops: num(p.offerCount) ?? 0, url: `${BASE}/ua${p.url}`,
  };
};

export async function search({ query, min, max, sort, limit }) {
  const path = ssdPath(query);
  const u = new URL(path ?? "/ua/sr/", BASE);
  if (path) { if (sort === "price") u.searchParams.set("sort", "priceUp"); }
  else u.searchParams.set("q", words(query).filter((w) => !SPEC.test(w)).join(" ") || query);
  const state = readNuxt(await getText(u))?.state;
  const list = path ? state?.catalog?.products?.collection : state?.sr?.productsSearch;
  if (!Array.isArray(list)) throw new SourceError("Hotline: формат страницы поиска изменился");
  const offers = list.filter((p) => p?.url && p.title).map(fromState).filter((o) => inRange(o.price, min, max));
  // Условия категории уже проверил сам Hotline.
  return { total: path ? num(state.catalog.filteredProductsCount) : num(state.sr.countProducts), offers: offers.map((o) => (path ? { ...o, exact: true } : o)).slice(0, limit) };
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
