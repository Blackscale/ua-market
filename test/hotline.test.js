import test from "node:test";
import assert from "node:assert/strict";
import { search, ssdPath } from "../src/hotline.js";
import { searchAll } from "../src/index.js";
import { matchShare } from "../src/util.js";

const item = (vendor, title, price, spec) => ({ url: `/computer-diski-ssd/${title.toLowerCase().replace(/\W+/g, "-")}/`, title, vendor: { title: vendor }, minPrice: price, maxPrice: price + 100, offerCount: 3, techShortSpecificationsList: spec.map((value) => ({ value })) });
const page = (state) => `<title>x</title><script>window.__NUXT__=(function(){return ${JSON.stringify({ state })}}())</script>`;
const mock = async (fn, run) => { const real = globalThis.fetch, calls = []; globalThis.fetch = async (u) => { calls.push(String(u)); return new Response(fn(String(u))); }; try { await run(calls); } finally { globalThis.fetch = real; } };

test("Hotline: запрос о SSD превращается в фильтры категории", () => {
  const c = "/ua/computer/diski-ssd/";
  assert.equal(ssdPath("SSD 1TB M.2 NVMe"), `${c}66705-19934740-619041-389297/`);
  assert.equal(ssdPath("ssd 1 tb m2"), `${c}66705-19934740-619041-389297-74675/`);
  assert.equal(ssdPath("SSD 1TB M.2 SATA"), `${c}66705-74675/`);
  assert.equal(ssdPath("ssd 512gb 2.5 sata"), `${c}66703-9376/`);
  assert.equal(ssdPath("ssd nvme 1тб 2230"), `${c}66705-19934740-619041-389297-375991/`);
  for (const q of ["Kingston NV3 1TB", "Kingston SSD 1TB", "ssd", "ноутбук 1tb ssd", "ssd 1tb корпус", "sony wh-1000xm5"]) assert.equal(ssdPath(q), null, q);
});
test("одинаковые характеристики узнаются в разной записи", () => {
  assert.equal(matchShare("Diski 1000 ГБ M.2 (PCI-E 4.0)", "1TB M.2 NVMe"), 1);
  assert.equal(matchShare("Диск 1 ТБ M2 NVMe", "1 tb m.2 pcie"), 1);
  assert.equal(matchShare("Disk 11TB", "1TB"), 0);
  assert.equal(matchShare("Disk 2.1TB", "1TB"), 0);
  assert.equal(matchShare("Disk 512GB", "1TB"), 0);
});
test("Hotline: дешёвая модель без слов M.2 и NVMe в названии не теряется", async () => {
  const list = [item("Brand", "P1 1 TB", 5000, ["SSD накопичувач", "1000 ГБ", "M.2 (PCI-E 3.0)"]), item("Other", "Caiman 1TB M.2 NVMe", 5600, ["SSD накопичувач", "1024 ГБ", "M.2 (PCI-E 3.0)"])];
  await mock(() => page({ catalog: { filteredProductsCount: 2, products: { collection: list } } }), async (calls) => {
    const { text } = await searchAll({ query: "SSD 1TB M.2 NVMe", sort: "price", sources: ["hotline"] });
    assert.match(calls[0], /diski-ssd\/66705-.*\?sort=priceUp$/);
    assert.ok(text.indexOf("Brand P1") > 0 && text.indexOf("Brand P1") < text.indexOf("Caiman"));
    assert.match(text, /M\.2 \(PCI-E 3\.0\)/); assert.doesNotMatch(text, /похожие/);
  });
});
test("Hotline: поиск по марке сверяет характеристики, а сломанная страница не выдаётся за пустую", async () => {
  const list = [item("Brand", "X9 1 TB", 7000, ["SSD накопичувач", "1000 ГБ", "SATA rev. 3.0"]), item("Brand", "X7 1 TB", 7500, ["SSD накопичувач", "1000 ГБ", "M.2 (PCI-E 4.0)"])];
  await mock(() => page({ sr: { countProducts: 2, productsSearch: list } }), async (calls) => {
    const { text } = await searchAll({ query: "Brand SSD 1TB NVMe", sort: "price", sources: ["hotline"] });
    assert.match(calls[0], /q=Brand\+SSD\+1TB$/); assert.match(text, /X7/); assert.doesNotMatch(text, /X9/);
  });
  await mock(() => "<html></html>", async () => { await assert.rejects(search({ query: "абвгд", limit: 5 }), /формат/); });
});
