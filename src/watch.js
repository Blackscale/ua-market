// Сохранённые поиски OLX: запоминаем, какие объявления уже показали,
// и при проверке сообщаем только о новых и подешевевших.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import * as olx from "./olx.js";
import { hostBudget, SourceError } from "./http.js";
import { matchesModel } from "./util.js";

const MAX_WATCHES = 10;
const MAX_SEEN = 400; // на один поиск: старые id забываем, файл не растёт
const SHOW = 10;

export const stateFile = () => join(process.env.UA_MARKET_STATE ?? join(homedir(), ".ua-market"), "olx-watch.json");

function load() {
  try {
    const d = JSON.parse(readFileSync(stateFile(), "utf8"));
    return d && typeof d.watches === "object" ? d : { watches: {} };
  } catch (e) {
    if (e.code === "ENOENT") return { watches: {} };
    throw new SourceError(`Не удалось прочитать сохранённые поиски: ${e.message}`);
  }
}
function save(d) {
  const f = stateFile();
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(`${f}.tmp`, JSON.stringify(d, null, 1));
  renameSync(`${f}.tmp`, f);
}
// Проверки и правки идут по очереди, чтобы не затереть файл друг другу.
let queue = Promise.resolve();
const locked = (fn) => (args) => {
  const run = queue.then(() => fn(args ?? {}));
  queue = run.catch(() => {});
  return run;
};

const key = (name) => name.trim().toLowerCase();
const rub = (v) => `${Math.round(v).toLocaleString("ru-RU").replace(/\s/g, " ")} ₴`;
const when = (iso) => (iso ? new Date(iso).toLocaleString("ru-RU", { timeZone: "Europe/Kyiv", dateStyle: "short", timeStyle: "short" }) : "ещё не было");
const describe = (w) => [
  `«${w.query}»`, w.min != null && `от ${rub(w.min)}`, w.max != null && `до ${rub(w.max)}`,
  w.condition === "used" ? "б/у" : w.condition === "new" ? "новое" : null,
  w.exclude?.length && `без слов: ${w.exclude.join(", ")}`, w.strict && "строго по модели",
].filter(Boolean).join(", ");
const line = (o, extra) => `- ${o.price != null ? rub(o.price) : "цена не указана"}${extra ? ` (${extra})` : ""} | ${o.title} | ${[o.condition, o.place, o.date && `обновлено ${o.date}`].filter(Boolean).join(" | ")} | ${o.url} | ref=${o.ref}`;

async function fetchMatches(w) {
  const { offers } = await olx.search({ query: w.query, min: w.min, max: w.max, condition: w.condition, limit: 40, newest: true });
  const bad = (w.exclude ?? []).map((x) => x.toLowerCase());
  return offers.filter((o) =>
    o.currency === "UAH" && (w.max == null || o.price > 0) && // «обмен» и «даром» с ценой 0 не нужны
    !bad.some((x) => o.title.toLowerCase().includes(x)) && (!w.strict || matchesModel(o.title, w.query)));
}

function remember(w, offers) {
  for (const o of offers) { delete w.seen[o.ref]; w.seen[o.ref] = o.price; }
  const ids = Object.keys(w.seen);
  for (const id of ids.slice(0, Math.max(0, ids.length - MAX_SEEN))) delete w.seen[id];
}

const budgetNote = () => {
  const b = hostBudget(olx.HOST);
  return b.blocked ? `OLX на паузе после отказа ещё ${b.waitMin} мин.` : `Запросов к OLX осталось ${b.left} из ${b.max} на ${b.windowMin} мин.`;
};

export const addWatch = locked(async ({ name, query, min_price: min, max_price: max, condition, exclude, strict }) => {
  if (min != null && max != null && min > max) throw new SourceError("min_price больше, чем max_price");
  const d = load();
  const label = (name ?? query).trim();
  const k = key(label);
  const old = d.watches[k];
  if (!old && Object.keys(d.watches).length >= MAX_WATCHES) throw new SourceError(`Сохранено уже ${MAX_WATCHES} поисков: удалите ненужный через olx_watch_remove. Каждый поиск — это запрос к OLX при каждой проверке`);
  const w = { name: label, query: query.trim(), min: min ?? null, max: max ?? null, condition: condition ?? null, exclude: (exclude ?? []).map((x) => x.trim()).filter(Boolean), strict: !!strict, created: old?.created ?? new Date().toISOString(), lastCheck: null, seen: null };
  d.watches[k] = w;
  let out;
  try {
    const found = await fetchMatches(w);
    w.seen = {}; remember(w, found); w.lastCheck = new Date().toISOString();
    const cheap = [...found].sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity)).slice(0, SHOW);
    out = [`${old ? "Обновлён" : "Сохранён"} поиск «${label}»: ${describe(w)}.`,
      found.length ? `Сейчас подходят ${found.length}, самые дешёвые:\n${cheap.map((o) => line(o)).join("\n")}` : "Сейчас подходящих объявлений нет.",
      "Они запомнены: olx_watch_check дальше покажет только новые и подешевевшие."];
  } catch (e) {
    if (!(e instanceof SourceError)) throw e;
    out = [`Поиск «${label}» сохранён, но OLX сейчас не ответил: ${e.message}`, "Первая проверка покажет всё, что подходит, и запомнит это."];
  }
  save(d);
  return [...out, budgetNote()].join("\n");
});

export const checkWatches = locked(async ({ name }) => {
  const d = load();
  const all = Object.values(d.watches);
  if (!all.length) return "Сохранённых поисков нет. Добавьте через olx_watch_add.";
  const list = name ? all.filter((w) => key(w.name) === key(name)) : all;
  if (!list.length) throw new SourceError(`Поиска «${name}» нет. Сохранены: ${all.map((w) => w.name).join(", ")}`);
  const parts = [];
  let found = 0, stopped = null;
  for (const w of list) {
    if (stopped) { parts.push(`## ${w.name}: не проверен — ${stopped}`); continue; }
    let offers;
    try {
      offers = await fetchMatches(w);
    } catch (e) {
      if (!(e instanceof SourceError)) throw e;
      // Лимит или отказ OLX: остальные поиски не трогаем, чтобы не усугубить.
      if (/лимит|пауз|403|429/.test(e.message)) stopped = e.message;
      parts.push(`## ${w.name}: OLX НЕ ОТВЕТИЛ\n${e.message}`);
      continue;
    }
    w.lastCheck = new Date().toISOString();
    if (!w.seen) {
      w.seen = {}; remember(w, offers); found += offers.length;
      const cheap = [...offers].sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity)).slice(0, SHOW);
      parts.push(offers.length ? `## ${w.name}: первая проверка, подходят ${offers.length}\n${cheap.map((o) => line(o)).join("\n")}` : `## ${w.name}: первая проверка, подходящих нет`);
      continue;
    }
    const fresh = offers.filter((o) => !(o.ref in w.seen));
    const cheaper = offers.filter((o) => o.ref in w.seen && w.seen[o.ref] != null && o.price < w.seen[o.ref]).map((o) => [o, w.seen[o.ref]]);
    remember(w, offers);
    found += fresh.length + cheaper.length;
    if (!fresh.length && !cheaper.length) { parts.push(`## ${w.name}: нового нет`); continue; }
    parts.push([`## ${w.name}: ${[fresh.length && `новых ${fresh.length}`, cheaper.length && `подешевело ${cheaper.length}`].filter(Boolean).join(", ")}`,
      ...fresh.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity)).slice(0, SHOW).map((o) => line(o, "новое")),
      ...cheaper.slice(0, SHOW).map(([o, was]) => line(o, `было ${rub(was)}`))].join("\n"));
  }
  save(d);
  const head = found ? `Найдено нового: ${found}. Телефон продавца сервер не получает: написать или позвонить можно со страницы объявления.` : "Новых и подешевевших объявлений нет.";
  return { text: [head, ...parts, budgetNote()].join("\n\n"), failed: parts.every((p) => p.includes("НЕ ОТВЕТИЛ") || p.includes("не проверен")) };
});

export const listWatches = locked(async () => {
  const all = Object.values(load().watches);
  if (!all.length) return "Сохранённых поисков нет.";
  return [...all.map((w) => `- ${w.name}: ${describe(w)} | последняя проверка: ${when(w.lastCheck)} | запомнено объявлений: ${Object.keys(w.seen ?? {}).length}`), budgetNote()].join("\n");
});

export const removeWatch = locked(async ({ name }) => {
  const d = load();
  if (!d.watches[key(name)]) throw new SourceError(`Поиска «${name}» нет`);
  delete d.watches[key(name)];
  save(d);
  return `Поиск «${name}» удалён.`;
});
