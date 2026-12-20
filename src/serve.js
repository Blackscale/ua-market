import { readFileSync } from "node:fs";
import { checkOptions, createApp } from "./app.js";
import { dropRoot } from "./owner.js";

const DATA = process.env.DATA_DIR ?? "/data";
const PORT = Number(process.env.PORT ?? 8099);
try {
  const o = JSON.parse(readFileSync(`${DATA}/options.json`, "utf8"));
  const { origin, password } = checkOptions(o);
  if (o.ebay_client_id) process.env.EBAY_CLIENT_ID = o.ebay_client_id;
  if (o.ebay_client_secret) process.env.EBAY_CLIENT_SECRET = o.ebay_client_secret;
  process.env.UA_MARKET_STATE = `${DATA}/state`; // сохранённые поиски OLX
  const file = dropRoot(DATA, [process.env.UA_MARKET_STATE]);
  createApp({ origin, password, file }).listen(PORT, () => console.error(`UA Market работает. Адрес для Claude: ${origin}/mcp`));
} catch (e) {
  console.error(`Не запустился: ${e.message}`);
  process.exit(1);
}
process.on("SIGTERM", () => process.exit(0));
