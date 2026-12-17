import { readFileSync } from "node:fs";
import { checkOptions, createWebApp } from "../web.js";
import { dropRoot } from "../owner.js";
import { haClient } from "./ha.js";
import { homeOptions } from "./options.js";
import { homeServer } from "./server.js";

const DATA = process.env.DATA_DIR ?? "/data";
const PORT = Number(process.env.PORT ?? 8098);
try {
  const o = JSON.parse(readFileSync(`${DATA}/options.json`, "utf8"));
  const { origin, password } = checkOptions(o);
  const options = homeOptions(o);
  const token = process.env.SUPERVISOR_TOKEN;
  if (!token) throw new Error("Нет доступа к Home Assistant");
  const file = dropRoot(DATA);
  const createServer = homeServer({ ha: haClient({ base: process.env.HA_API, token }), options });
  createWebApp({ origin, password, file, createServer, name: "Дом для виджета", asks: `доступ к сводке дома${options.climate ? ", кондиционеру" : ""}${options.door_script ? " и двери подъезда" : ""}`, scope: "home" })
    .listen(PORT, () => console.error(`Дом для виджета работает. Адрес для Claude: ${origin}/mcp`));
} catch (e) {
  console.error(`Не запустился: ${e.message}`);
  process.exit(1);
}
process.on("SIGTERM", () => process.exit(0));
