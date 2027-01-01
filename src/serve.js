import { readFileSync } from "node:fs";
import { checkOptions, createApp } from "./app.js";
import { dropRoot } from "./owner.js";
import { hostname } from "node:os";
import { dirname } from "node:path";
import { createServer } from "./index.js";
import { announce, createLocalApp, localKey } from "./local.js";

const DATA = process.env.DATA_DIR ?? "/data";
const PORT = Number(process.env.PORT ?? 8099);
const LOCAL_PORT = 8100; // только внутри Home Assistant, в config.yaml не открыт

// Подключение к самому Home Assistant. Если не вышло, вход для Claude работает как раньше.
function offerToHomeAssistant(dir) {
  const token = process.env.SUPERVISOR_TOKEN;
  if (!token) return;
  const fail = (e) => console.error(`Home Assistant не подключён: ${e.message}`);
  try {
    const key = localKey(`${dir}/local.key`);
    const url = `http://${hostname()}:${LOCAL_PORT}/mcp`;
    createLocalApp({ key, createServer }).listen(LOCAL_PORT, async (err) => {
      if (err) return fail(err);
      for (let i = 1; ; i++) {
        try { await announce({ token, url, key }); return console.error("Home Assistant: UA Market предложен в «Обнаружено»"); }
        catch (e) { if (i === 5) return fail(e); await new Promise((r) => setTimeout(r, i * 10000)); }
      }
    });
  } catch (e) { fail(e); }
}

try {
  const o = JSON.parse(readFileSync(`${DATA}/options.json`, "utf8"));
  const { origin, password } = checkOptions(o);
  if (o.ebay_client_id) process.env.EBAY_CLIENT_ID = o.ebay_client_id;
  if (o.ebay_client_secret) process.env.EBAY_CLIENT_SECRET = o.ebay_client_secret;
  process.env.UA_MARKET_STATE = `${DATA}/state`; // сохранённые поиски OLX
  const file = dropRoot(DATA, [process.env.UA_MARKET_STATE]);
  createApp({ origin, password, file }).listen(PORT, () => console.error(`UA Market работает. Адрес для Claude: ${origin}/mcp`));
  offerToHomeAssistant(dirname(file));
} catch (e) {
  console.error(`Не запустился: ${e.message}`);
  process.exit(1);
}
process.on("SIGTERM", () => process.exit(0));
