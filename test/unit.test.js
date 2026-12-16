import test from "node:test";
import assert from "node:assert/strict";
import { readNuxt, findKey, num, matchesModel, inRange, plain } from "../src/util.js";
import { resolveRef, rank } from "../src/index.js";
import { readPlasticQuery, fits, kilos } from "../src/plastic.js";
import { fromState } from "../src/prom.js";
import { toOffer as aliOffer, readInit } from "../src/aliexpress.js";
import { shippingUsd } from "../src/abroad.js";
import { searchAbroad, resetToken } from "../src/ebay.js";

test("NUXT читается без выполнения кода", () => {
  globalThis.pwned = false;
  const h = `<script>window.__NUXT__=(function(a,b){return {x:{edges:[{node:{firmTitle:a,price:b,neg:-5,f:!1,evil:(globalThis.pwned=true)}}]}}}("Shop",1200));</script>`;
  const e = findKey(readNuxt(h), "edges", Array.isArray);
  assert.equal(e[0].node.firmTitle, "Shop");
  assert.equal(e[0].node.price, 1200);
  assert.equal(e[0].node.neg, -5);
  assert.equal(e[0].node.f, false);
  assert.equal(globalThis.pwned, false);
});
test("числа с пробелами", () => { assert.equal(num("1 200"), 1200); assert.equal(num("1 200,50"), 1200.5); assert.equal(num("—"), null); });
test("модель в названии", () => { assert.ok(matchesModel("Філамент Bambu Lab PLA Silk+", "филамент bambu pla silk")); assert.ok(!matchesModel("Сопло Bambu", "bambu pla")); assert.ok(matchesModel("SSD Kingston 1 TB", "ssd 1tb")); });
test("границы цены", () => { assert.ok(inRange(5, 1, null)); assert.ok(!inRange(null, 1, null)); assert.ok(inRange(null)); });
test("html в текст", () => assert.equal(plain("a<br>b &amp; c&#39;"), "a\nb & c'"));
test("ссылки: только свои домены", () => {
  assert.deepEqual(resolveRef("https://rozetka.com.ua/ua/x/p641745968/"), ["rozetka", "641745968"]);
  assert.deepEqual(resolveRef("https://hard.rozetka.com.ua/ua/x/p1/"), ["rozetka", "1"]);
  assert.equal(resolveRef("https://hotline.ua/ua/a/b/")[0], "hotline");
  assert.equal(resolveRef("olx:123")[1], "123");
  for (const bad of ["http://localhost/", "https://evil.com/p1/", "https://evilprom.ua/x", "https://prom.ua.evil.com/", "file:///etc/passwd", "abc"]) assert.throws(() => resolveRef(bad), undefined, bad);
});
test("сортировка: гривна раньше валюты, без цены в конце", () => {
  const o = (price, currency, title = "PLA") => ({ price, currency, title });
  assert.deepEqual(rank([o(5, "USD"), o(null, "UAH"), o(300, "UAH"), o(1, "UAH", "ABS")], "pla", "price").map((x) => x.price), [300, null, 5]);
});
test("нет в наличии — в конец; без точных совпадений показываем похожее", () => {
  const o = (title, price, available = true) => ({ title, price, available, currency: "UAH" });
  assert.deepEqual(rank([o("K5", 1, false), o("K5", 9)], "k5", "price").map((x) => x.price), [9, 1]);
  assert.equal(rank([o("K8", 1)], "k5", "relevance").length, 1);
  assert.equal(rank([o("K8", 1), o("K5", 2)], "k5", "relevance")[0].title, "K5");
});
test("магазины филамента включаются только по делу", () => {
  for (const q of ["petg", "petg черный", "PLA білий 1 кг", "coPET", "филамент для 3д принтера", "пла белый", "petg black 1.75", "silk pla"]) assert.ok(readPlasticQuery(q), q);
  for (const q of ["bambu lab pla silk", "sunlu petg", "dyson v15", "чехол tpu iphone", "планшет samsung", "чохол tpu", "пластиковое окно", "термопаста"]) assert.equal(readPlasticQuery(q), null, q);
});
test("отбор пластика: цвет, материал, волокно", () => {
  const black = readPlasticQuery("petg черный");
  assert.ok(fits("Філамент PETG (CoPET) 1,75 мм, 0,85 кг, чорний", black));
  assert.ok(!fits("Філамент PETG (CoPET) 1,75 мм, 0,85 кг, білий", black));
  assert.ok(!fits("Філамент PETG-CF 1,75 мм, чорний", black));
  assert.ok(!fits("Філамент PLA 1,75 мм, чорний", black));
  assert.ok(fits("Філамент PETG-CF 1,75 мм, чорний", readPlasticQuery("petg-cf")));
  assert.equal(kilos("coPET, Ø1,75мм / 0,75кг"), 0.75);
});
test("Prom: ссылка и название берутся у продавца, а не у модели", () => {
  const item = { __typename: "ProductItem", product: { id: 5, name: "PLA Refill", urlText: "pla", price: "1100", discountedPrice: "1002", newModelId: "-9", priceCurrency: "UAH", company: { name: "Shop", opinionStats: { opinionPositivePercent: 98, opinionTotal: 40 } }, model: { name: "PLA Spool" } } };
  const [o] = fromState(`window.ApolloCacheState = ${JSON.stringify({ a: [item, item] })};\n window.X = 1;`);
  assert.equal(o.title, "PLA Refill"); assert.equal(o.price, 1002); assert.equal(o.url, "https://prom.ua/ua/p5-pla.html"); assert.match(o.sellerScore, /98%/);
});
test("ссылки новых магазинов", () => {
  assert.deepEqual(resolveRef("https://3dplast.ua/index.php?route=product/product&path=124&product_id=1135"), ["3dplast", "/index.php?route=product/product&path=124&product_id=1135"]);
  assert.equal(resolveRef("3dplast:/a-1/b-2")[0], "3dplast");
  assert.equal(resolveRef("https://monofilament.com.ua/ua/products/a/b")[0], "monofilament");
});
test("AliExpress: скидка новичка убирается из цены", () => {
  const item = (sources, full, sale, promo = "", pis = "") => ({ productId: "1", title: { displayTitle: "PETG" }, prices: { salePrice: { minPrice: sale, currencyCode: "UAH" } }, sellingPoints: sources.map((source) => ({ source })), trace: { utLogMap: { promotionResultDetails: promo }, pdpParams: { pdp_npi: encodeURIComponent(`6@dis!UAH!${full}!${sale}!!!1!1!@x!1!sea!UA!0!ABX!1!0!n_tag:-1;pisId:${pis}`), pdp_cdi: encodeURIComponent('{"shipFrom":"CN"}') } } });
  const w = ["card_new_user_welcomedeal_atm", "Free_Shipping_atm"];
  const known = aliOffer(item(w, 790.38, 529.28, "5000000218180966:1:14062;5000000223290942:1:1718;5000000217047956:1:10330", "5000000218180966"));
  assert.equal(known.price.toFixed(2), "669.90"); assert.equal(known.priceUpTo, false); assert.equal(known.oldPrice, 790.38); assert.equal(known.freeShip, true);
  const unknown = aliOffer(item(w, 1345.94, 507.91));
  assert.equal(unknown.price, 1345.94); assert.equal(unknown.priceUpTo, true);
  const usual = aliOffer(item(["bigSale_atm"], 1477, 1063));
  assert.equal(usual.price, 1063); assert.equal(usual.priceUpTo, false); assert.equal(usual.freeShip, false);
  assert.equal(readInit('window._init_data_= { data: {"a":{"b":"}\\"{"}} }; x').a.b, '}"{');
});
test("NP Shopping: совпадает с примерами самого сервиса", () => {
  assert.equal(shippingUsd("germany", 2.5), 17.5);
  assert.equal(shippingUsd("poland", 8.3), 25.5);
  assert.equal(shippingUsd("france", 16), 48);
  assert.equal(shippingUsd("poland", 0.501), 8); assert.equal(shippingUsd("usa", 0.3), 8); assert.equal(shippingUsd("usa", 1.6), 22); assert.equal(shippingUsd("usa", 1, true), 16.5);
  assert.throws(() => shippingUsd("usa", 31));
});
test("длинный запрос по цене: близкие вместо пустоты, посторонние отсеяны", () => {
  const o = (title, price) => ({ title, price, currency: "UAH" });
  const q = "bambu lab a1 mini hardened steel hotend";
  assert.deepEqual(rank([o("Hotend for Bambu Lab A1 hardened steel", 90), o("Steel bottle", 5)], q, "price").map((x) => x.price), [90]);
});
test("eBay: запросы, расчёт и ошибки на имитации API", async () => {
  const real = globalThis.fetch, calls = [];
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
  let keyOk = true, expired = false;
  globalThis.fetch = async (url, o = {}) => {
    const u = new URL(url); calls.push({ u, o });
    if (u.host === "bank.gov.ua") return reply([{ cc: "USD", rate: 45 }, { cc: "EUR", rate: 50 }, { cc: "GBP", rate: 58 }, { cc: "PLN", rate: 11 }]);
    if (u.pathname.endsWith("/token")) return keyOk ? reply({ access_token: "T", expires_in: 7200 }) : reply({ error: "invalid_client" }, 401);
    if (expired) { expired = false; return reply({}, 401); }
    return reply({ total: 2, itemSummaries: [
      { itemId: "a", title: "Keyboard", price: { value: "100.00", currency: "USD" }, shippingOptions: [{ shippingCost: { value: "10.00", currency: "USD" } }], itemLocation: { country: "US" }, seller: { username: "shop", feedbackPercentage: "99.5", feedbackScore: 1200 }, itemWebUrl: "https://www.ebay.com/itm/1?x=1" },
      { itemId: "b", title: "Cable", price: { value: "20.00", currency: "USD" } } ] });
  };
  try {
    delete process.env.EBAY_CLIENT_ID; process.env.EBAY_CLIENT_SECRET = "${user_config.ebay_client_secret}"; resetToken();
    await assert.rejects(searchAbroad({ query: "kb" }), /не указан ключ/);
    process.env.EBAY_CLIENT_ID = "me-SBX-1"; process.env.EBAY_CLIENT_SECRET = "cert";
    await assert.rejects(searchAbroad({ query: "kb" }), /Sandbox/);
    process.env.EBAY_CLIENT_ID = "me-PRD-1"; keyOk = false;
    await assert.rejects(searchAbroad({ query: "kb" }), (e) => /не принял ключ/.test(e.message) && !e.message.includes("cert") && !e.message.includes("me-PRD"));
    keyOk = true; calls.length = 0; expired = true;
    const r = await searchAbroad({ query: "kb", countries: ["usa", "uk"], max_price: 9000, sort: "price" });
    const s = calls.filter((c) => c.u.pathname.endsWith("/search")).at(-1);
    assert.match(s.u.searchParams.get("filter"), /deliveryCountry:UA/); assert.match(calls.find((c) => c.o.headers?.["X-EBAY-C-MARKETPLACE-ID"] === "EBAY_US").u.searchParams.get("filter"), /price:\[\.\.200\.00\],priceCurrency:USD/);
    assert.equal(s.o.headers["X-EBAY-C-ENDUSERCTX"], "contextualLocation=country%3DUA");
    assert.match(r.text, /итого около 4 950 ₴ \| Keyboard/); assert.match(r.text, /eBay Великобритания: ничего подходящего/); assert.ok(!r.text.includes("?x=1"));
    const n = await searchAbroad({ query: "kb", mode: "np_shopping", countries: ["usa"], weight_kg: 1 });
    assert.match(calls.at(-1).u.searchParams.get("filter"), /deliveryCountry:US,itemLocationCountry:US/);
    assert.match(n.text, /итого около 5 625 ₴/); // 4500 + 450 + $15 × 45
  } finally { globalThis.fetch = real; delete process.env.EBAY_CLIENT_ID; delete process.env.EBAY_CLIENT_SECRET; resetToken(); }
});
