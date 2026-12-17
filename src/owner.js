// Папка для входов: создаём с правами администратора и сразу от них отказываемся.
import { chmodSync, chownSync, existsSync, mkdirSync, statSync } from "node:fs";

export function dropRoot(DATA) {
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
  return `${dir}/logins.json`;
}
