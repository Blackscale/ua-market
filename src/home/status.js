// Одна короткая сводка дома: только сущности, которые владелец вписал в настройки.
const H = 3600e3;
const USABLE = 0.9; // доля ёмкости, которая доходит до розетки
const num = (s) => { const v = s && s.state !== "" ? Number(s.state) : NaN; return Number.isFinite(v) ? v : null; };
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
const ms = (d) => Date.parse(d?.dateTime ?? "");
const cut = (s, n) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

// Есть ли сеть: датчик напряжения (больше 100 В) или датчик вида on/off.
export function gridOn(s) {
  if (!s) return null;
  if (s.state === "on" || s.state === "off") return s.state === "on";
  const v = num(s);
  return v == null ? null : v > 100;
}

export function splitHomework(summary) {
  const t = String(summary ?? "");
  const m = t.match(/^(.{2,40}?)\s+[—–-]\s+([\s\S]+)$/);
  return m ? { subject: cut(m[1], 40), text: cut(m[2], 160) } : { subject: cut(t, 160), text: "" };
}

// Хватит ли станции: на ближайшее отключение, а если света уже нет — до конца текущего.
export function reserve({ battery, load, grid, outages, capacity, now }) {
  if (battery == null || !load || load < 1 || !capacity) return null;
  const left = (capacity * USABLE * battery) / 100 / load;
  const o = grid === false ? outages.find((x) => x.start <= now && x.end > now) : outages.find((x) => x.start > now);
  const need = o ? (o.end - Math.max(o.start, now)) / H : null;
  return { hours: r1(left), start: o?.start ?? null, end: o?.end ?? null, spare_min: need == null ? null : Math.round((left - need) * 60) };
}

export async function homeStatus(ha, o, now = Date.now()) {
  const failed = [];
  const get = async (name, id, fn) => {
    if (!id) return null;
    try { return await fn(id); } catch (e) { failed.push(name); console.error(`${name}: ${e.message}`); return null; }
  };
  const st = (name, id) => get(name, id, ha.state);
  const span = (from, to) => (id) => ha.events(id, new Date(now + from * H), new Date(now + to * H));
  const [battery, load, grid, outage, t, h, climate, water, todo, shifts, parcels] = await Promise.all([
    st("battery", o.battery), st("load", o.load), st("grid", o.grid), get("outages", o.outages, span(-24, 48)),
    st("temperature", o.temperature), st("humidity", o.humidity), st("climate", o.climate), st("water", o.water),
    get("homework", o.homework, ha.todo), get("shifts", o.shifts, span(-12, 24 * 7)), st("parcels", o.parcels),
  ]);
  const outages = (outage ?? []).map((e) => ({ start: ms(e.start), end: ms(e.end) })).filter((e) => e.end > e.start).sort((a, b) => a.start - b.start).slice(0, 12);
  const days = Object.fromEntries((outage ?? []).filter((e) => e.start?.date).slice(0, 4).map((e) => [e.start.date, cut(e.description || e.summary, 40)]));
  const power = battery || load || grid ? { battery: r1(num(battery)), load: num(load) == null ? null : Math.round(num(load)), grid: gridOn(grid) } : null;
  const known = climate && !["unavailable", "unknown"].includes(climate.state);
  return {
    now, failed, power,
    reserve: power && reserve({ ...power, outages, capacity: o.capacity_wh, now }),
    outages: outage && { list: outages, days },
    room: t || h ? { t: r1(num(t)), h: num(h) == null ? null : Math.round(num(h)) } : null,
    ac: known ? { on: climate.state !== "off", mode: climate.state, target: climate.attributes?.temperature ?? null } : null,
    water: r1(num(water)),
    homework: todo && {
      date: todo.map((i) => i.description ?? i.due ?? "").find((d) => /^\d{4}-\d\d-\d\d/.test(d))?.slice(0, 10) ?? null,
      items: todo.slice(0, 12).map((i) => ({ ...splitHomework(i.summary), done: i.status === "completed" })),
    },
    shifts: shifts && shifts.map((e) => ({ title: cut(e.summary, 60), start: ms(e.start), end: ms(e.end) })).filter((e) => e.end > now).sort((a, b) => a.start - b.start).slice(0, 2),
    parcels: num(parcels),
    door: Boolean(o.door_script),
  };
}
