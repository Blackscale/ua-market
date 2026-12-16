// Готовит файлы, которые компьютер скачивает при обновлении.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const ha = readFileSync("ha/ua_market/config.yaml", "utf8").match(/^version: "(.+)"$/m)?.[1];
const ext = JSON.parse(readFileSync("manifest.json", "utf8")).version;
if (ha !== version || ext !== version) throw new Error(`Версии расходятся: package ${version}, HA ${ha}, расширение ${ext}`);
const code = readFileSync("server/core.cjs");
mkdirSync("desktop", { recursive: true });
writeFileSync("desktop/core.cjs", code);
writeFileSync("desktop/latest.json", JSON.stringify({ version, sha256: createHash("sha256").update(code).digest("hex") }, null, 2) + "\n");
console.log(`Готово: ${version}`);
