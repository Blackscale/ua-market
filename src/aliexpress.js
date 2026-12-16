import { getText, forget, SourceError } from "./http.js";
import { num, plain } from "./util.js";

// Обычные настройки витрины: страна доставки и валюта. Аккаунт не нужен.
const COOKIE = "aep_usuc_f=site=glo&c_tp=UAH&region=UA&b_locale=en_US; intl_locale=en_US";

export function readInit(html) {
  const m = html.match(/_init_data_\s*=\s*\{\s*data:\s*/);
  if (!m) return null;
  const start = m.index + m[0].length;
  let depth = 0, str = false, esc = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (str) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') str = false;
    } else if (c === '"') str = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      try { return JSON.parse(html.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

const decode = (s) => { try { return decodeURIComponent(s ?? ""); } catch { return ""; } };

export function toOffer(x) {
  const sale = num(x.prices?.salePrice?.minPrice);
  if (!/^\d+$/.test(String(x.productId ?? "")) || sale == null) return null;
  const marks = new Set((x.sellingPoints ?? []).map((s) => s.source));
  const trace = x.trace?.pdpParams ?? {};
  // «dis!UAH!<полная>!<со скидкой>!…»
  const full = num(decode(trace.pdp_npi).match(/!UAH!([\d.]+)!/)?.[1]);
  const from = decode(trace.pdp_cdi).match(/"shipFrom":"(\w{2})"/)?.[1];
  // Без входа в аккаунт сайт показывает цены для новичков. Все скидки расписаны по номерам,
  // номер скидки новичка стоит отдельно (pisId): прибавляем её обратно и получаем обычную цену.
  const log = x.trace?.utLogMap ?? {};
  const id = decode(trace.pdp_npi).match(/pisId:(\d+)/)?.[1];
  const bonus = num(String(log.promotionResultDetails ?? "").split(";").map((d) => d.split(":")).find(([n]) => n === id)?.[2]);
  const newcomer = bonus > 0 || [...marks].some((s) => /^(card_new_user_welcomedeal|welcomedeal)/.test(s)) || /new_user/.test(log.ump_atmospheres ?? "");
  const usual = bonus > 0 ? sale + bonus / 100 : null;
  const price = !newcomer ? sale : usual ?? Math.max(full ?? sale, sale);
  return {
    source: "AliExpress", ref: `aliexpress:${x.productId}`, title: plain(x.title?.displayTitle), currency: x.prices.salePrice.currencyCode ?? "UAH",
    price, priceUpTo: newcomer && usual == null,
    oldPrice: !(newcomer && usual == null) && full > price + 1 ? full : null, available: true,
    freeShip: [...marks].some((s) => /free_?shipping/i.test(s)), shipFrom: from === "CN" ? "из Китая" : from ? `из ${from}` : null,
    rating: num(x.evaluation?.starRating), sold: plain(x.trade?.tradeDesc).replace(/\s*sold/i, "") || null,
    url: `https://www.aliexpress.com/item/${x.productId}.html`,
  };
}

export async function search({ query, min, max, limit, freeDelivery }) {
  const slug = query.trim().replace(/[\s/?#%&]+/g, "-");
  const u = new URL(`https://www.aliexpress.com/w/wholesale-${encodeURIComponent(slug)}.html`);
  if (min != null) u.searchParams.set("minPrice", String(Math.floor(min)));
  if (max != null) u.searchParams.set("maxPrice", String(Math.ceil(max)));
  // Сортировка сайта по цене отдаёт посторонние мелочи или пустую страницу,
  // поэтому берём 60 самых подходящих товаров, а сортирует их общий код.
  const html = await getText(u, { Cookie: COOKIE });
  const f = readInit(html)?.data?.root?.fields;
  if (!f) {
    forget(u);
    throw new SourceError(/_____tmd_____|x5secdata|punish/i.test(html) ? "AliExpress: сайт показал проверку на бота, данных нет. Попробуйте позже" : "AliExpress: формат страницы поиска изменился");
  }
  const shipTo = f.pageInfo && JSON.stringify(f.pageInfo).match(/ship_to_country\\*":\\*"(\w{2})/)?.[1];
  if (shipTo && shipTo !== "UA") throw new SourceError(`AliExpress: сайт подобрал товары для другой страны (${shipTo}), а не для Украины`);
  const offers = (f.mods?.itemList?.content ?? []).map(toOffer).filter((o) => o && (!freeDelivery || o.freeShip));
  return { total: num(f.pageInfo?.totalResults), offers: offers.slice(0, limit) };
}

export async function details() {
  throw new SourceError("AliExpress: карточку товара расширение не читает, откройте ссылку в браузере. Там же видна цена выбранного варианта и срок доставки");
}
