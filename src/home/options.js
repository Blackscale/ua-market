// Каждое поле принимает сущность только своего вида: опечатка не откроет лишнего.
const KINDS = {
  battery: ["sensor"], load: ["sensor"], grid: ["sensor", "binary_sensor"], outages: ["calendar"], temperature: ["sensor"], humidity: ["sensor"],
  climate: ["climate"], water: ["sensor"], homework: ["todo"], shifts: ["calendar"], parcels: ["sensor"], door_script: ["script"],
};
export function homeOptions(o) {
  const out = { capacity_wh: Number(o.capacity_wh) || null };
  for (const [k, kinds] of Object.entries(KINDS)) {
    const id = String(o[k] ?? "").trim();
    if (!id) continue;
    if (!/^[a-z_]+\.[a-z0-9_]+$/.test(id) || !kinds.includes(id.split(".")[0])) throw new Error(`Поле ${k}: нужна сущность вида ${kinds.map((x) => `${x}.имя`).join(" или ")}`);
    out[k] = id;
  }
  if (Object.keys(out).length === 1) throw new Error("Впишите хотя бы одну сущность");
  return out;
}
