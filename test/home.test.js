import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer as http } from "node:http";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { gridOn, homeStatus, reserve, splitHomework } from "../src/home/status.js";
import { homeOptions } from "../src/home/options.js";
import { haClient } from "../src/home/ha.js";
import { homeServer } from "../src/home/server.js";
import { HOME_VERSION } from "../src/home/version.js";

const T = (s) => Date.parse(`2026-12-17T${s}:00+02:00`);
const ev = (a, b, summary = "Outage") => ({ start: { dateTime: `2026-12-17T${a}:00+02:00` }, end: { dateTime: `2026-12-17T${b}:00+02:00` }, summary });
const options = homeOptions({ battery: "sensor.b", load: "sensor.l", grid: "sensor.v", capacity_wh: 1536, outages: "calendar.o", temperature: "sensor.t", humidity: "sensor.h", climate: "climate.a", water: "sensor.w", homework: "todo.d", shifts: "calendar.s", parcels: "sensor.p", door_script: "script.door" });
const STATES = { "sensor.b": "100", "sensor.l": "194", "sensor.v": "235.6", "sensor.t": "22.5", "sensor.h": "29", "sensor.w": "70.07", "sensor.p": "2", "climate.a": "off" };

async function fakeHa(over = {}) {
  const calls = [];
  const srv = http((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c)).on("end", () => {
      const u = new URL(req.url, "http://x"), id = u.pathname.split("/").pop();
      const send = (o, s = 200) => { res.writeHead(s, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
      if (req.headers.authorization !== "Bearer tok" || over.down) return send({}, 401);
      if (u.pathname.startsWith("/states/")) { const s = { ...STATES, ...over }[id]; return s == null ? send({}, 404) : send({ entity_id: id, state: s, attributes: id === "climate.a" ? { temperature: 23 } : { secret: "лишнее" } }); }
      if (id === "calendar.o") return send([ev("16:00", "22:00"), ev("07:00", "12:30"), { start: { date: "2026-12-18" }, end: { date: "2026-12-19" }, description: "waiting_for_schedule" }]);
      if (id === "calendar.s") return send([ev("07:00", "15:00", "Зміна 7-15 мідл")]);
      if (id === "get_items") return send({ service_response: { "todo.d": { items: [{ summary: "Математика — Стр 166", status: "completed", description: "2026-12-17" }, { summary: "Історія — § 15.\nМапа", status: "needs_action", description: "2026-12-17" }] } } });
      calls.push([u.pathname, JSON.parse(body)]); send([]);
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  return { ha: haClient({ base: `http://127.0.0.1:${srv.address().port}`, token: "tok" }), calls, close: () => { srv.close(); srv.closeAllConnections(); } };
}

test("сводка собирается и считает запас как виджет в Windows", async () => {
  const f = await fakeHa();
  const s = await homeStatus(f.ha, options, T("07:20"));
  f.close();
  assert.deepEqual(s.failed, []);
  assert.deepEqual(s.power, { battery: 100, load: 194, grid: true });
  assert.deepEqual(s.reserve, { hours: 7.1, start: T("16:00"), end: T("22:00"), spare_min: 68 });
  assert.deepEqual(s.outages.list[0], { start: T("07:00"), end: T("12:30") });
  assert.deepEqual(s.outages.days, { "2026-12-18": "waiting_for_schedule" });
  assert.deepEqual(s.room, { t: 22.5, h: 29 });
  assert.deepEqual(s.ac, { on: false, mode: "off", target: 23 });
  assert.equal(s.water, 70.1);
  assert.deepEqual(s.homework, { date: "2026-12-17", items: [{ subject: "Математика", text: "Стр 166", done: true }, { subject: "Історія", text: "§ 15. Мапа", done: false }] });
  assert.equal(s.shifts[0].title, "Зміна 7-15 мідл");
  assert.equal(s.parcels, 2);
  assert.ok(!JSON.stringify(s).includes("лишнее"));
});

test("недоступные данные становятся null, остальное остаётся", async () => {
  const f = await fakeHa({ "sensor.b": "unavailable", "climate.a": "unavailable", "sensor.w": null });
  const s = await homeStatus(f.ha, options, T("07:20"));
  f.close();
  assert.equal(s.power.battery, null); assert.equal(s.reserve, null); assert.equal(s.ac, null); assert.equal(s.water, null);
  assert.deepEqual(s.failed, ["water"]);
});

test("запас во время отключения считается до его конца", () => {
  const outages = [{ start: T("16:00"), end: T("22:00") }];
  assert.equal(reserve({ battery: 50, load: 230.4, grid: false, outages, capacity: 1536, now: T("20:00") }).spare_min, 60);
  assert.equal(reserve({ battery: 50, load: 0, grid: false, outages, capacity: 1536, now: T("20:00") }), null);
  assert.equal(reserve({ battery: 50, load: 100, grid: false, outages: [], capacity: 1536, now: T("20:00") }).spare_min, null);
});

test("свет и задания разбираются", () => {
  assert.equal(gridOn({ state: "0" }), false); assert.equal(gridOn({ state: "on" }), true); assert.equal(gridOn({ state: "unknown" }), null); assert.equal(gridOn({ state: "" }), null);
  assert.deepEqual(splitHomework("Зошит"), { subject: "Зошит", text: "" });
});

test("в настройках поле принимает только свой вид сущности", () => {
  for (const bad of [{ door_script: "lock.front" }, { battery: "sensor.a/../../config" }, { climate: "switch.a" }, {}]) assert.throws(() => homeOptions(bad));
});

test("кнопки и отметки инструментов", async () => {
  const f = await fakeHa();
  const connect = async (make) => { const [a, b] = InMemoryTransport.createLinkedPair(); const c = new Client({ name: "t", version: "1" }); await make().connect(a); await c.connect(b); return c; };
  const make = homeServer({ ha: f.ha, options });
  const c = await connect(make);
  const tools = Object.fromEntries((await c.listTools()).tools.map((t) => [t.name, t.annotations]));
  assert.equal(tools.home_status.readOnlyHint, true); assert.equal(tools.set_ac.destructiveHint, false); assert.equal(tools.open_door.destructiveHint, true);
  assert.equal(JSON.parse((await c.callTool({ name: "home_status", arguments: {} })).content[0].text).power.battery, 100);
  await c.callTool({ name: "set_ac", arguments: { on: true } });
  await c.callTool({ name: "open_door", arguments: {} });
  const again = await (await connect(make)).callTool({ name: "open_door", arguments: {} });
  assert.equal(again.isError, true, "второе открытие подряд не уходит");
  assert.deepEqual(f.calls, [["/services/climate/turn_on", { entity_id: "climate.a" }], ["/services/script/turn_on", { entity_id: "script.door" }]]);
  const lite = await connect(homeServer({ ha: f.ha, options: homeOptions({ battery: "sensor.b" }) }));
  assert.deepEqual((await lite.listTools()).tools.map((t) => t.name), ["home_status"]);
  f.close();
  const down = await fakeHa({ down: true });
  assert.equal((await (await connect(homeServer({ ha: down.ha, options }))).callTool({ name: "home_status", arguments: {} })).isError, true);
  down.close();
});

test("версии совпадают", () => {
  assert.match(readFileSync("ha/home_widget/config.yaml", "utf8"), new RegExp(`^version: "${HOME_VERSION}"$`, "m"));
});
