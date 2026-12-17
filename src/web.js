// Общая HTTPS-обвязка со входом по паролю для приложений Home Assistant.
import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { getOAuthProtectedResourceMetadataUrl, mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { OwnerAuth } from "./auth.js";

export function checkOptions({ public_url, password }) {
  let u;
  try { u = new URL(String(public_url ?? "").trim()); } catch { throw new Error("Укажите public_url — адрес из KeenDNS, например https://market.имя.keenetic.link"); }
  if (u.protocol !== "https:") throw new Error("public_url должен начинаться с https://");
  if (String(password ?? "").length < 12) throw new Error("Задайте пароль не короче 12 символов");
  return { origin: u.origin, password: String(password) };
}

export function createWebApp({ origin, password, file, createServer, name, asks, scope }) {
  const mcpUrl = new URL("/mcp", origin);
  const auth = new OwnerAuth({ password, file, resource: mcpUrl.href, name, asks, scope });
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // запросы приходят через роутер
  app.use((_req, res, next) => { res.set("X-Content-Type-Options", "nosniff"); next(); });
  app.get("/health", (_req, res) => res.type("text").send("ok"));
  app.use(mcpAuthRouter({
    provider: auth, issuerUrl: new URL(origin), resourceServerUrl: mcpUrl, resourceName: name, scopesSupported: [scope],
    clientRegistrationOptions: { clientSecretExpirySeconds: 0 },
  }));
  app.post("/login", express.urlencoded({ extended: false, limit: "4kb" }), auth.login);
  app.all("/mcp", requireBearerAuth({ verifier: auth, resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpUrl), expectedResource: mcpUrl }));
  app.post("/mcp", express.json({ limit: "64kb" }), async (req, res) => {
    const server = createServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all("/mcp", (_req, res) => res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Method not allowed" } }));
  app.use((_req, res) => res.status(404).type("text").send("Not found"));
  app.use((err, _req, res, _next) => {
    if (!err.status || err.status >= 500) console.error("Ошибка:", err.message);
    if (res.headersSent) return res.end();
    res.status(err.status ?? 500).json({ error: err.status && err.status < 500 ? "bad_request" : "server_error" });
  });
  return app;
}
