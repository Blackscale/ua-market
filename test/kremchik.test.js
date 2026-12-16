// Разметка повторяет сайт, но товары, продавцы и цены вымышлены.
import test from "node:test";
import assert from "node:assert/strict";
import { parseItem, parseLotText, parseSeller, costFor, rankNames, perfumeId, perfumePrices } from "../src/kremchik.js";
import { getDetails } from "../src/index.js";

const lot = (id, seller, text, price) => `<div id="lot${id}" data-cususerid="${id}" itemprop="offers">${text} <a href="#">купить на витрине <b>${seller}</b></a><link itemprop="availability" href="https://schema.org/InStock"/><meta itemprop="price" content="${price}.00"/></div>`;
const page = (title, lots) => `<h1>Brand Scent 42</h1><table><tbody id="product_post"><tr itemprop="offers"><td itemprop="name">Парфуми <b>2мл.</b></td><td><b itemprop="price" content="300.00">300 ₴</b></td><td><link itemprop="availability" href="https://schema.org/InStock"/></td></tr></tbody></table><div id="custshopList"><h4>${title}</h4>${lots.join("")}</div>`;
const RU = page("🎁 Предложения с частных витрин: 5 <button>ℹ️</button>", [
  lot(1, "anna", "🍷Распив/делюсь Parfum 280 ₴ <span>🏷️от 3мл. <i>270 ₴</i>, свободно 96 мл.</span>", 280), lot(2, "boris", "🍷Распив/делюсь EDP 250 ₴ , свободно 2 мл.", 250),
  lot(3, "vera", "⚗️Остаток во флаконе 12 из 30 мл. Parfum 2200 ₴", 2200), lot(4, "gleb", "🏺Фирменный пробник 1.8 мл. EDP 450 ₴👤", 450),
  lot(5, "dina", "Сбор на текущий🍹 распив Parfum 220 ₴ за 1 мл. 🏷️от 5мл. <i>200 ₴</i>, свободно 29 мл.", 220)]);
const UK = page("🎁 Пропозиції з приватних колекцій 5 <button>ℹ️</button>", [
  lot(1, "anna", "🍷Розпив/ділюся Parfum 280 ₴ <span>🏷️від 3мл. <i>270 ₴</i> , вільно 96 мл.</span>", 280), lot(2, "boris", "🍷Розпив/ділюся EDP 250 ₴ , вільно 2 мл.", 250),
  lot(3, "vera", "⚗️Залишки у флаконі 12 з 30 мл. Parfum 2200 ₴", 2200), lot(4, "gleb", "🏺Фірмовий пробник 1.8 мл. EDP 450 ₴👤", 450),
  lot(5, "dina", "Збираю компанію 🍹Розпив ПОТОЧНИЙ Parfum 220 ₴ за 1 мл. 🏷️від 5мл. <i>200 ₴</i> , вільно 29 мл.", 220)]);

test("Кремчик: русская и украинская страницы разбираются одинаково", () => {
  const pick = (h) => { const i = parseItem(h, 7); assert.equal(i.announced, 5); return i.offers.map((o) => [o.seller, o.type, o.price, o.ml ?? null, o.tierFrom ?? null, o.tierPerMl ?? null, o.freeMl ?? null]); };
  assert.deepEqual(pick(UK), pick(RU));
  assert.deepEqual(pick(RU).map((o) => o[1]), ["fixed", "decant", "decant", "leftover", "fixed", "group"]);
});
test("Кремчик: цена за мл не выдаётся за цену объёма", () => {
  const [shop, anna, boris, vera] = parseItem(RU, 7).offers;
  assert.equal(costFor(anna, 2).total, 560); assert.equal(costFor(anna, 3).total, 810);
  assert.equal(costFor(boris, 5), null); assert.equal(costFor(vera, 5), null);
  assert.equal(costFor(shop, 2).total, 300); assert.equal(costFor(shop, 5), null);
  const odd = parseLotText("🍾Splitting EDP 90 ₴, 50 мл", 90);
  assert.equal(odd.type, "unknown"); assert.equal(costFor(odd, 5), null);
});
test("Кремчик: репутация без контактов", () => {
  for (const t of ["Количество завершенных сделок <b>2406</b> Репутация&nbsp;за&nbsp;сделки: 100% ( 498 / 0 / 1 )", "Кількість завершених угод 2406 Репутація за угоди: 100% ( 498 / 0 / 1 )"]) {
    const r = parseSeller(`<p>Телефон +380000000000</p>${t}`);
    assert.deepEqual([r.percent, r.good, r.bad, r.deals], [100, 498, 1, 2406]); assert.ok(!JSON.stringify(r).includes("380"));
  }
});
test("Кремчик: версии ароматов не путаются", () => {
  const p = [{ name: "Brand Scent", cs: 17 }, { name: "Brand Scent 42 Man", cs: 2 }];
  assert.match(rankNames("Brand Scent 42", p)[0].name, /42/); assert.equal(rankNames("Brand Scent", p)[0].name, "Brand Scent");
  assert.equal(rankNames("Organ 2", [{ name: "Organ #4", cs: 1 }, { name: "Organ #2", cs: 0 }])[0].name, "Organ #2");
  assert.ok(rankNames("Tombée", [{ name: "La Nuit Tombee", cs: 1 }])[0].all);
});
test("Кремчик: принимаются только свои ссылки", () => {
  for (const ok of ["30783", "kremchik:30783", "https://kremchik.ua/item-30783/", "https://kremchik.ua/item-30783/#lot1"]) assert.equal(perfumeId(ok), 30783);
  for (const bad of ["https://evil.com/item-1/", "https://kremchik.ua.evil.com/item-1/", "https://kremchik.ua/customshop-1/", "x"]) assert.throws(() => perfumeId(bad), /нужна ссылка/);
});
test("Кремчик: поиск, цены и карточка на имитации сайта", async () => {
  const real = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, o) => {
    calls.push([url, o]);
    if (url.endsWith("product_search.php")) return new Response(JSON.stringify({ prod: [{ pgid: 8, name: "Brand Scent", cs: 17, pr: 0 }, { pgid: 7, name: "Brand Scent 42 Man", cs: 5, pr: 300 }] }));
    return new Response(RU);
  };
  try {
    const t = await perfumePrices({ query: "Brand Scent 42", ml: 5, reputation: false });
    assert.equal(calls[0][1].method, "POST"); assert.equal(JSON.parse(calls[0][1].body).query, "Brand Scent 42"); assert.equal(calls[1][0], "https://kremchik.ua/item-7/");
    assert.match(t, /1 000 ₴ за 5 мл \(200 ₴\/мл\) \| dina/); assert.match(t, /остаток 12 из 30 мл/); assert.match(t, /ref=kremchik:8/);
    assert.ok(t.indexOf("dina") < t.indexOf("anna"));
    const n = calls.length; await perfumePrices({ ref: "kremchik:7", reputation: false }); assert.equal(calls.length, n, "повтор берётся из кэша");
    await assert.rejects(perfumePrices({}), /query или ref/);
    globalThis.fetch = async () => new Response("", { status: 403 });
    await assert.rejects(perfumePrices({ ref: "kremchik:9" }), /403/);
    await assert.rejects(getDetails({ ref: "https://kremchik.ua/forum" }), /нужна ссылка/);
  } finally { globalThis.fetch = real; }
});
