import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO, newer, pick, update } from "../src/updater.js";

const sha = (s) => createHash("sha256").update(s).digest("hex");
const github = (version, code, sum = sha(code)) => async (url, o) => {
  assert.equal(o.redirect, "error"); assert.ok(url.startsWith(REPO));
  return new Response(url.endsWith("latest.json") ? JSON.stringify({ version, sha256: sum }) : code);
};
const tmp = () => mkdtempSync(join(tmpdir(), "uam-up-"));

test("сравнение версий", () => {
  assert.ok(newer("0.10.0", "0.9.9")); assert.ok(!newer("0.9.0", "0.9.0")); assert.ok(!newer("0.8.0", "0.9.0"));
  for (const bad of ["../1.0.0", "1.0", "1.0.0-x", "", null, undefined]) assert.ok(!newer(bad, "0.1.0"));
});
test("новая версия скачивается и включается, старая удаляется", async () => {
  const d = tmp();
  assert.equal(pick(d, "0.9.0"), null);
  assert.equal(await update(d, "0.9.0", github("0.9.0", "x")), null);
  assert.equal(await update(d, "0.9.0", github("0.9.1", "a")), "0.9.1");
  assert.equal(await update(d, "0.9.0", github("0.9.1", "a")), null);
  assert.equal(await update(d, "0.9.0", github("0.9.2", "b")), "0.9.2");
  assert.deepEqual(readdirSync(d).sort(), ["core-0.9.2.cjs", "state.json"]);
  assert.equal(pick(d, "0.9.0").version, "0.9.2");
  assert.equal(pick(d, "1.0.0"), null, "встроенная новее");
});
test("подменённый файл не запускается", async () => {
  const d = tmp();
  await assert.rejects(update(d, "0.9.0", github("0.9.1", "a", sha("другое"))), /сумма/);
  assert.equal(pick(d, "0.9.0"), null);
  await update(d, "0.9.0", github("0.9.1", "a"));
  appendFileSync(join(d, "core-0.9.1.cjs"), "!");
  assert.equal(pick(d, "0.9.0"), null);
  await assert.rejects(update(tmp(), "0.9.0", github("0.9.1", "a".repeat(10_000_001))), /большой/);
  assert.equal(await update(tmp(), "0.9.0", github("../../x", "a")), null);
});
test("падающая версия отключается, исправленная включается", async () => {
  const d = tmp();
  await update(d, "0.9.0", github("0.9.1", "a"));
  pick(d, "0.9.0").ok(); // удачный запуск сбрасывает счёт
  for (let i = 0; i < 3; i++) assert.ok(pick(d, "0.9.0"));
  assert.equal(pick(d, "0.9.0"), null);
  await update(d, "0.9.0", github("0.9.2", "b"));
  assert.ok(pick(d, "0.9.0"));
});
