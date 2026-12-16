// Запускает самую свежую версию поиска и в фоне проверяет, нет ли новее.
import { createRequire } from "node:module";
import { join } from "node:path";
import { dataDir, pick, update } from "./updater.js";
import { VERSION } from "./version.js";

const log = (t) => console.error(`UA Market: ${t}`);
const load = createRequire(__filename);
const auto = process.env.UA_MARKET_AUTO_UPDATE !== "false";
const dir = process.env.UA_MARKET_DATA_DIR || dataDir();

const fresh = auto ? pick(dir, VERSION) : null;
let running = VERSION;
try {
  if (fresh) { load(fresh.file); running = fresh.version; setTimeout(fresh.ok, 5000).unref(); }
} catch (e) { log(`версия ${fresh.version} не запустилась (${e.message}), включаю встроенную`); }
if (running === VERSION) load(join(__dirname, "core.cjs"));
log(`работает версия ${running}`);

const check = () => update(dir, VERSION).then((v) => v && log(`скачана версия ${v}, включится после перезапуска Claude`), (e) => log(`обновление не проверено: ${e.message}`));
if (auto) { setTimeout(check, 3000).unref(); setInterval(check, 6 * 3600_000).unref(); }
