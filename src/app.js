// HTTP-версия для работы дома на постоянно включённом устройстве.
import { createServer } from "./index.js";
import { createWebApp } from "./web.js";
export { checkOptions } from "./web.js";

export const createApp = (o) => createWebApp({ ...o, createServer, name: "UA Market", asks: "доступ к поиску по магазинам", scope: "search" });
