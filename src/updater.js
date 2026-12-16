// Обновление версии для компьютера. Новый код берётся только из своего репозитория,
// сверяется с контрольной суммой и включается при следующем запуске Claude.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const REPO = "https://raw.githubusercontent.com/Blackscale/ua-market/main/desktop/";
const MAX = 10_000_000;
const TRIES = 3;

const parts = (v) => (/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v) ? v.split(".").map(Number) : null);
export function newer(a, b) {
  const x = parts(a), y = parts(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
const sha = (b) => createHash("sha256").update(b).digest("hex");

export function dataDir(env = process.env, platform = process.platform) {
  if (platform === "win32") return join(env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "ua-market-mcp");
  if (platform === "darwin") return join(homedir(), "Library", "Application Support", "ua-market-mcp");
  return join(env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "ua-market-mcp");
}

const readState = (dir) => { try { return JSON.parse(readFileSync(join(dir, "state.json"), "utf8")); } catch { return null; } };
const write = (path, data) => { const tmp = `${path}.${process.pid}.tmp`; writeFileSync(tmp, data); renameSync(tmp, path); };
const saveState = (dir, s) => write(join(dir, "state.json"), JSON.stringify(s));

// Какой код запускать: скачанный, если он новее встроенного, цел и не падал при запуске; иначе null.
export function pick(dir, builtin) {
  const s = readState(dir);
  if (!s || !newer(s.version, builtin) || (s.tries ?? 0) >= TRIES) return null;
  const file = join(dir, `core-${s.version}.cjs`);
  try { if (sha(readFileSync(file)) !== s.sha256) return null; } catch { return null; }
  try { saveState(dir, { ...s, tries: (s.tries ?? 0) + 1 }); } catch { return null; }
  return { version: s.version, file, ok: () => { const c = readState(dir); if (c?.version === s.version) saveState(dir, { ...c, tries: 0 }); } };
}

async function download(url, max, get) {
  const r = await get(url, { redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`GitHub ответил ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > max) throw new Error("файл слишком большой");
  return b;
}

// Возвращает номер скачанной версии или null, если новее ничего нет.
export async function update(dir, builtin, get = fetch) {
  const info = JSON.parse((await download(`${REPO}latest.json`, 10_000, get)).toString("utf8"));
  const saved = readState(dir);
  const have = saved && newer(saved.version, builtin) ? saved.version : builtin;
  if (!newer(info.version, have) || !/^[0-9a-f]{64}$/.test(info.sha256)) return null;
  const code = await download(`${REPO}core.cjs`, MAX, get);
  if (sha(code) !== info.sha256) throw new Error("контрольная сумма не совпала, попробую позже");
  mkdirSync(dir, { recursive: true });
  write(join(dir, `core-${info.version}.cjs`), code);
  saveState(dir, { version: info.version, sha256: info.sha256, tries: 0 });
  if (saved && parts(saved.version) && saved.version !== info.version) rmSync(join(dir, `core-${saved.version}.cjs`), { force: true });
  return info.version;
}
