// Вход для самого Home Assistant: отдельный порт внутри его сети (в роутер не выходит) и свой ключ.
// Ключ приложение придумывает само и передаёт через Supervisor, вводить его никуда не нужно.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const sha = (s) => createHash("sha256").update(s).digest();

export function localKey(file) {
  try {
    const k = readFileSync(file, "utf8").trim();
    if (/^[\w-]{43}$/.test(k)) return k;
  } catch (e) { if (e.code !== "ENOENT") throw e; }
  const k = randomBytes(32).toString("base64url");
  writeFileSync(`${file}.tmp`, k, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  return k;
}

export function createLocalApp({ key, createServer }) {
  const want = sha(`Bearer ${key}`);
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => (timingSafeEqual(sha(req.get("authorization") ?? ""), want) ? next() : res.status(401).json({ error: "unauthorized" })));
  app.post("/mcp", express.json({ limit: "64kb" }), async (req, res) => {
    const server = createServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.use((_req, res) => res.status(405).set("Allow", "POST").json({ error: "method_not_allowed" }));
  app.use((err, _req, res, _next) => {
    if (!err.status || err.status >= 500) console.error("Ошибка:", err.message);
    if (res.headersSent) return res.end();
    res.status(err.status ?? 500).json({ error: err.status && err.status < 500 ? "bad_request" : "server_error" });
  });
  return app;
}

// Сообщает Home Assistant, что здесь есть MCP-сервер: он появится в «Обнаружено».
export async function announce({ token, url, key, base = "http://supervisor" }) {
  const r = await fetch(`${base}/discovery`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ service: "mcp", config: { url, token: key } }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`Supervisor ответил ${r.status}`);
}
