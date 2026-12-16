import { chmodSync, chownSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { checkOptions, createApp } from "./app.js";

const DATA = process.env.DATA_DIR ?? "/data";
const PORT = Number(process.env.PORT ?? 8099);
try {
  const o = JSON.parse(readFileSync(`${DATA}/options.json`, "utf8"));
  const { origin, password } = checkOptions(o);
  if (o.ebay_client_id) process.env.EBAY_CLIENT_ID = o.ebay_client_id;
  if (o.ebay_client_secret) process.env.EBAY_CLIENT_SECRET = o.ebay_client_secret;
  const dir = `${DATA}/auth`;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Настройки прочитаны, права администратора больше не нужны.
  if (process.getuid?.() === 0) {
    chownSync(dir, 1000, 1000);
    if (existsSync(`${dir}/logins.json`)) chownSync(`${dir}/logins.json`, 1000, 1000);
    const { mode } = statSync(DATA);
    if (!(mode & 1)) chmodSync(DATA, (mode & 0o777) | 1); // иначе обычный пользователь не дойдёт до dir
    process.setgroups([]); process.setgid(1000); process.setuid(1000);
  }
  createApp({ origin, password, file: `${dir}/logins.json` }).listen(PORT, () => console.error(`UA Market работает. Адрес для Claude: ${origin}/mcp`));
} catch (e) {
  console.error(`Не запустился: ${e.message}`);
  process.exit(1);
}
process.on("SIGTERM", () => process.exit(0));
