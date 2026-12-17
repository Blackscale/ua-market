import test from "node:test";
import assert from "node:assert/strict";
import { readSpoolQuery, spoolFit } from "../src/plastic.js";
import * as sunlu from "../src/sunlu3d.js";
import * as f24 from "../src/filament24.js";
import { resolveRef } from "../src/index.js";

const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
const item = (name, slug, price, state = "InStock") => ({ item: { "@type": "Product", name, url: `https://sunlu3d.com.ua/filament/${slug}/`, offers: { price, availability: `https://schema.org/${state}` } } });
const variant = (line, slug, color, sku, price) => ({ "@type": "Product", name: `${line} — ${color} (${sku.endsWith("R") ? "Без котушки (refill)" : "З котушкою"})`, sku, url: `https://filament24.com.ua/product/${slug}?color=${sku.slice(0, 5)}`, offers: { price, availability: "https://schema.org/InStock" } });
const PAGES = {
  "https://sunlu3d.com.ua/": ld({ "@type": "ItemList", itemListElement: [
    item("PLA Classic White (Білий)", "pla-bilyi", "552"), item("PLA White (Білий)", "pla-bilyi-zvychainyi", "544"), item("PLA Wood Walnut (Горіх)", "pla-wood-horikh", "990"),
    item("PLA Classic Grey Refill (Сірий (без котушки))", "pla-siryi-refil", "529", "PreOrder"), item("TPU 90A White (Білий)", "tpu-90a-bilyi", "1041"), item("TPU 95A White (Білий)", "tpu-bilyi", "812"),
    item("Silk PLA+ Dual Color Black Gold (Чорний/Золотий)", "silk-1", "878"), item("PLA Transparent Clear (Прозорий безбарвний)", "pla-clear", "610"), item("PLA Transparent Mint Ice (М'ятний)", "pla-mint", "600"),
  ] }),
  "https://filament24.com.ua/catalog": ld({ "@type": "ItemList", itemListElement: ["pla-basic:PLA Basic", "pla-wood:PLA Wood", "petg-cf:PETG-CF"].map((x) => ({ name: x.split(":")[1], url: `https://filament24.com.ua/product/${x.split(":")[0]}` })) }),
  "https://filament24.com.ua/product/pla-basic": ld({ "@type": "ProductGroup", name: "PLA Basic", hasVariant: [variant("PLA Basic", "pla-basic", "Чорний", "10101-S", "949"), variant("PLA Basic", "pla-basic", "Чорний", "10101-R", "835"), variant("PLA Basic", "pla-basic", "Гарбузовий", "10301-S", "949")] }),
  "https://filament24.com.ua/product/pla-wood": ld({ "@type": "ProductGroup", name: "PLA Wood", hasVariant: [variant("PLA Wood", "pla-wood", "Чорний горіх", "13107-S", "1325")] }),
};
globalThis.fetch = async (u) => (PAGES[u] ? new Response(PAGES[u]) : new Response("", { status: 404 }));
const titles = async (shop, query) => (await shop.search({ query, limit: 9 })).offers.map((o) => o.title);

test("магазины одной марки: чужие марки и не филамент пропускаются", () => {
  for (const q of ["sunlu pla wood", "PLA дерево", "tpu 95a", "двухцветный pla", "petg черный", "филамент для 3д принтера", "PLA 1kg 1.75mm"]) assert.ok(sunlu.relevant(q), q);
  for (const q of ["bambu lab pla", "kingroon pla", "чехол tpu iphone", "сушилка sunlu для филамента", "хотенд bambu a1", "dyson v15"]) assert.ok(!sunlu.relevant(q), q);
  for (const q of ["bambu lab pla wood", "bambulab petg hf", "tpu for ams"]) assert.ok(f24.relevant(q), q);
  for (const q of ["sunlu petg", "kingroon pla"]) assert.ok(!f24.relevant(q), q);
});

test("SUNLU3D: цвет, эффект, твёрдость и обычный PLA раньше матового", async () => {
  assert.deepEqual(await titles(sunlu, "sunlu pla білий"), ["SUNLU PLA White (Білий)", "SUNLU PLA Classic White (Білий)"]);
  assert.deepEqual(await titles(sunlu, "pla дерево"), ["SUNLU PLA Wood Walnut (Горіх)"]);
  assert.deepEqual(await titles(sunlu, "sunlu tpu 95a"), ["SUNLU TPU 95A White (Білий)"]);
  assert.equal((await titles(sunlu, "pla прозрачный"))[0], "SUNLU PLA Transparent Clear (Прозорий безбарвний)");
  assert.equal((await titles(sunlu, "двухцветный pla")).length, 1);
  const refill = (await sunlu.search({ query: "sunlu pla refill", limit: 9 })).offers;
  assert.equal(refill.length, 1);
  assert.equal(refill[0].available, false);
  assert.equal(refill[0].status, "предзаказ");
});

test("Filament24: катушка и refill различаются, чёрный орех не чёрный PLA Basic", async () => {
  const spool = (await f24.search({ query: "bambu lab pla basic black з котушкою", limit: 9 })).offers;
  assert.equal(spool[0].price, 949);
  assert.ok(spool.every((o) => o.note === "на катушке"));
  const refill = (await f24.search({ query: "bambu pla black refill", limit: 9 })).offers;
  assert.deepEqual(refill.map((o) => o.price), [835]);
  assert.equal((await f24.details("/product/pla-basic?color=10101&spool=0")).price, 835);
  assert.equal((await f24.details("/product/pla-basic?color=10101")).price, 949);
  assert.match((await titles(f24, "bambu pla basic orange"))[0], /Гарбузовий/);
  await assert.rejects(f24.details("/cart"));
  await assert.rejects(sunlu.details("/kabinet/"));
});

test("карбон показывается, только если его просили", () => {
  assert.equal(spoolFit("Bambu Lab PETG-CF — Чорний", readSpoolQuery("petg", /^bambu$/)), null);
  assert.notEqual(spoolFit("Bambu Lab PETG-CF — Чорний", readSpoolQuery("petg-cf", /^bambu$/)), null);
});

test("ссылки новых магазинов распознаются", () => {
  assert.deepEqual(resolveRef("https://filament24.com.ua/product/pla-wood?color=13107"), ["filament24", "/product/pla-wood?color=13107"]);
  assert.deepEqual(resolveRef("https://sunlu3d.com.ua/filament/pla-bilyi/"), ["sunlu3d", "/filament/pla-bilyi/"]);
});
