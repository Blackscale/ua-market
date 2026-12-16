import { getJson, SourceError } from "./http.js";
import { plain, num } from "./util.js";

const API = "https://product-api.rozetka.com.ua/v4/goods";
const q = (id) => `front-type=xl&country=UA&lang=ua&goodsId=${id}`;
const main = async (id) => {
  const d = (await getJson(`${API}/get-main?${q(id)}`)).data;
  if (!d?.title) throw new SourceError("Rozetka: товар не найден");
  return d;
};
const STATUS = { available: "в наличии", limited: "заканчивается", unavailable: "нет в наличии", out_of_stock: "нет в наличии", waiting: "ожидается", archive: "снят с продажи" };

const toOffer = (d) => ({
  source: "Rozetka", ref: `rozetka:${d.id}`, title: plain(d.title), price: num(d.price), currency: "UAH",
  oldPrice: num(d.old_price) > num(d.price) ? num(d.old_price) : null,
  status: STATUS[d.sell_status] ?? d.sell_status,
  available: d.sell_status === "available" || d.sell_status === "limited",
  rating: num(d.comments_mark) || null, reviews: num(d.comments_amount) || null,
  smart: d.premium?.available === true,
  url: d.href,
});

export async function search({ query, min, max, sort, limit, freeDelivery }) {
  const u = new URL("https://search.rozetka.com.ua/ua/search/api/v6/");
  u.searchParams.set("text", query);
  if (min != null || max != null) u.searchParams.set("price", `${Math.floor(min ?? 0)}-${Math.ceil(max ?? 99999999)}`);
  if (sort === "price") u.searchParams.set("sort", "cheap");
  if (freeDelivery) u.searchParams.set("premium", "tovari-s-besplatnoy-dostavkoy");
  let d = (await getJson(u)).data;
  // На общие запросы («пылесос моющий») поиск отвечает переадресацией в категорию.
  if (d?.meta?.navigateTo && !d.goods) {
    u.searchParams.set("redirected", "1");
    d = (await getJson(u)).data;
  }
  if (!Array.isArray(d?.goods)) throw new SourceError("Rozetka: формат поиска изменился");
  // Поиск отдаёт только id, карточка каждого товара — отдельный запрос.
  const ids = d.goods.slice(0, limit).map((g) => g.id);
  const got = await Promise.allSettled(ids.map(main));
  const ok = got.filter((r) => r.status === "fulfilled").map((r) => toOffer(r.value)).filter((o) => !freeDelivery || o.smart);
  if (ids.length && !ok.length) throw got[0].reason;
  return { total: d.quantities?.goods_quantity_total_found ?? null, offers: ok };
}

export async function details(id) {
  if (!/^\d+$/.test(id)) throw new SourceError("Rozetka: неверный id товара");
  const [d, ch] = await Promise.all([main(id), getJson(`${API}/get-characteristic?${q(id)}`).catch(() => null)]);
  const specs = (ch?.data ?? []).flatMap((g) => g.options ?? []).map((o) => [o.title, (o.values ?? []).map((v) => v.title).join(", ")]);
  return { ...toOffer(d), specs, description: plain(d.description?.text) };
}
