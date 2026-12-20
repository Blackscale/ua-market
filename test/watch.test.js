// Ответы OLX вымышлены; сеть подменена, настоящих запросов нет.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getText, hostBudget, limitHost } from "../src/http.js";
import * as olx from "../src/olx.js";
import { addWatch, checkWatches, listWatches, removeWatch, stateFile } from "../src/watch.js";

process.env.UA_MARKET_STATE = mkdtempSync(join(tmpdir(), "ua-market-"));
const realFetch = globalThis.fetch;
let ads = [], calls = [], status = 200;
globalThis.fetch = async (url) => {
  calls.push(String(url));
  return new Response(status === 200 ? JSON.stringify({ data: ads, metadata: { visible_total_count: ads.length } }) : "Request blocked", { status });
};
test.after(() => { globalThis.fetch = realFetch; });
// Без пауз между запросами, иначе тесты шли бы минуту; остальные правила прежние.
const fresh = (o = {}) => limitHost(olx.HOST, { ...olx.LIMITS, gap: 0, jitter: 0, ...o });
const ad = (id, title, price, city = "Київ") => ({ id, title, url: `https://www.olx.ua/d/obyavlenie/${id}.html`, params: [{ key: "price", value: { value: price, currency: "UAH" } }, { key: "state", value: { key: "used" } }], location: { city: { name: city } }, created_time: "2026-12-20T10:00:00+02:00" });

test("OLX: не больше 12 запросов за 30 минут, кэш лимит не тратит", async () => {
  fresh(); calls = []; ads = [];
  for (let i = 0; i < 12; i++) await getText(`https://www.olx.ua/api/v1/offers/?query=q${i}`);
  await getText("https://www.olx.ua/api/v1/offers/?query=q0"); // из кэша
  assert.equal(calls.length, 12);
  await assert.rejects(getText("https://www.olx.ua/api/v1/offers/?query=q99"), /лимит 12 запросов за 30 мин исчерпан, следующий через 30 мин/);
  assert.equal(calls.length, 12);
  assert.equal(hostBudget(olx.HOST).left, 0);
  // Через 30 минут окно освобождается.
  assert.equal(hostBudget(olx.HOST, Date.now() + 30 * 60_000 + 1).left, 12);
});

test("OLX: после 403 запросы на паузе 35 минут и не повторяются", async () => {
  fresh(); calls = []; status = 403;
  await assert.rejects(getText("https://www.olx.ua/api/v1/offers/?query=ban"), /403/);
  status = 200;
  await assert.rejects(getText("https://www.olx.ua/api/v1/offers/?query=other"), /на паузе ещё 35 мин/);
  assert.equal(calls.length, 1);
  assert.ok(hostBudget(olx.HOST).blocked);
});

test("OLX: другие сайты лимит не трогает", async () => {
  fresh({ max: 1 }); calls = [];
  await getText("https://www.olx.ua/api/v1/offers/?query=one");
  await getText("https://example.com/a"); await getText("https://example.com/b");
  assert.equal(calls.length, 3);
});

test("Сохранённый поиск: сначала текущие, потом только новые и подешевевшие", async () => {
  fresh(); calls = [];
  ads = [ad(1, "PS3 Slim 320 GB, 2 джойстики", 3000), ad(2, "Диск для PS3 Slim", 300), ad(3, "PS3 Slim обмен", 0), ad(4, "PS3 Slim 500 ГБ", 3400, "Львів")];
  const added = await addWatch({ name: "PS3", query: "ps3 slim", max_price: 3500, exclude: ["диск"] });
  assert.match(added, /Сейчас подходят 2/);
  assert.match(added, /3 000 ₴ \| PS3 Slim 320 GB/);
  assert.doesNotMatch(added, /Диск|обмен/);
  const u = new URL(calls.at(-1));
  assert.equal(u.searchParams.get("sort_by"), "created_time:desc");
  assert.equal(u.searchParams.get("filter_float_price:to"), "3500");

  // Тот же ответ из кэша: сообщать не о чем, лимит не тратится.
  assert.match((await checkWatches({})).text, /нового нет/);

});

test("Сохранённый поиск: свежий ответ сайта", async () => {
  fresh({ ttl: 0 }); calls = [];
  ads = [ad(5, "PS3 Slim + 2 геймпади", 3200, "Ірпінь"), ad(1, "PS3 Slim 320 GB, 2 джойстики", 2700), ad(4, "PS3 Slim 500 ГБ", 3400, "Львів")];
  const r = (await checkWatches({})).text;
  assert.match(r, /Найдено нового: 2/);
  assert.match(r, /3 200 ₴ \(новое\) \| PS3 Slim \+ 2 геймпади/);
  assert.match(r, /2 700 ₴ \(было 3 000 ₴\)/);
  assert.doesNotMatch(r, /500 ГБ/);
  assert.match((await checkWatches({})).text, /Новых и подешевевших объявлений нет/);
  const saved = JSON.parse(readFileSync(stateFile(), "utf8"));
  assert.deepEqual(Object.keys(saved.watches), ["ps3"]);
  assert.match(await listWatches(), /PS3: «ps3 slim», до 3 500 ₴, без слов: диск/);
});

test("Сохранённый поиск: при лимите остальные поиски не трогаем", async () => {
  fresh({ ttl: 0, max: 1 }); calls = []; ads = [];
  await addWatch({ name: "a", query: "rtx 3060" }); // тратит единственный запрос
  await addWatch({ name: "b", query: "steam deck" }); // сохраняется без проверки
  calls = [];
  const r = await checkWatches({});
  assert.equal(calls.length, 0);
  assert.match(r.text, /лимит 1 запросов/);
  assert.match(r.text, /не проверен/);
  await removeWatch({ name: "a" }); await removeWatch({ name: "b" }); await removeWatch({ name: "ps3" });
  assert.equal(await listWatches(), "Сохранённых поисков нет.");
});
