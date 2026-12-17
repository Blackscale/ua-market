// Доступ к Home Assistant изнутри приложения. Наружу отдаётся только то, что собрано в status.js.
export function haClient({ base = "http://supervisor/core/api", token, timeout = 6000 }) {
  const ask = async (method, path, body) => {
    const r = await fetch(`${base}${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(timeout),
    });
    if (!r.ok) throw new Error(`Home Assistant ответил ${r.status}`);
    return r.json();
  };
  return {
    state: (id) => ask("GET", `/states/${id}`),
    events: (id, start, end) => ask("GET", `/calendars/${id}?${new URLSearchParams({ start: start.toISOString(), end: end.toISOString() })}`),
    todo: async (id) => (await ask("POST", "/services/todo/get_items?return_response", { entity_id: id })).service_response?.[id]?.items ?? [],
    call: (domain, service, data) => ask("POST", `/services/${domain}/${service}`, data),
  };
}
