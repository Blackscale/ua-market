import { parse } from "acorn";

export const num = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(/[\s  ]/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export const plain = (s) =>
  String(s ?? "")
    .replace(/<(br|\/p|\/li|\/div)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
      if (e[0] !== "#") return ENT[e.toLowerCase()] ?? m;
      const c = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m;
    })
    .replace(/[ \t ]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();

export const inRange = (p, min, max) =>
  (min == null && max == null) || (p != null && (min == null || p >= min) && (max == null || p <= max));

// Латиница и числа в запросе — это обычно бренд и модель. При сортировке по цене
// требуем их в названии, иначе наверх всплывают посторонние дешёвые товары.
export const modelTokens = (q) => (q.toLowerCase().match(/[a-z0-9][a-z0-9.+-]*/g) ?? []).map((t) => t.replace(/[.+-]+$/, "")).filter(Boolean);
// Одно и то же продавцы пишут по-разному: NVMe и PCI-E, M.2 и M2, 1TB и 1000 ГБ.
const sameAs = (w) => {
  if (w === "nvme" || w === "pcie" || w === "pci-e") return ["nvme", "pcie", "pci-e", "pciexpress"];
  if (w === "m2" || w === "m.2") return ["m.2", "m2"];
  const c = w.match(/^(\d+(?:\.\d+)?)(tb|gb)$/);
  if (!c) return [w];
  const [n, u] = [Number(c[1]), c[2]];
  const cyr = `${c[1]}${u === "tb" ? "тб" : "гб"}`;
  return u === "tb" && n < 100 ? [w, cyr, `${n * 1000}gb`, `${n * 1000}гб`, `${n * 1024}gb`, `${n * 1024}гб`] : [w, cyr];
};
// «1tb» не должно находиться внутри «11tb»: перед числом не может стоять цифра.
const has = (t, x) => {
  for (let i = t.indexOf(x); i >= 0; i = t.indexOf(x, i + 1)) if (!/^\d.*(?:[tg]b|[тг]б)$/.test(x) || !/[\d.]/.test(t[i - 1] ?? "")) return true;
  return false;
};
// Доля слов запроса, найденных в названии: 1 — точное совпадение.
export const matchShare = (title, q) => {
  const t = title.toLowerCase();
  const tight = t.replace(/\s+/g, ""); // «1 TB» и «1TB» — одно и то же
  const words = modelTokens(q.replace(/(\d)\s+([tg]b)\b/gi, "$1$2"));
  return words.length ? words.filter((w) => sameAs(w).some((x) => has(t, x) || has(tight, x))).length / words.length : 1;
};
export const matchesModel = (title, q) => matchShare(title, q) === 1;

export function ldJson(html) {
  const out = [];
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      out.push(...[JSON.parse(m[1])].flat());
    } catch {}
  }
  return out;
}

// window.__NUXT__ — это JS-выражение, а не JSON. Код со страницы не исполняем:
// разбираем его в дерево и читаем только литералы.
export function readNuxt(html) {
  const m = html.match(/window\.__NUXT__=([\s\S]*?)<\/script>/);
  if (!m) return null;
  const expr = parse(m[1], { ecmaVersion: "latest" }).body[0]?.expression;
  if (expr?.type !== "CallExpression") return null;
  const scope = new Map();
  const ev = (n) => {
    switch (n?.type) {
      case "Literal": return n.value;
      case "Identifier": return scope.get(n.name);
      case "ArrayExpression": return n.elements.map(ev);
      case "ObjectExpression": {
        const o = Object.create(null);
        for (const p of n.properties) if (p.type === "Property" && !p.computed) o[p.key.name ?? p.key.value] = ev(p.value);
        return o;
      }
      case "UnaryExpression": {
        const v = ev(n.argument);
        return n.operator === "-" ? -v : n.operator === "!" ? !v : undefined;
      }
      default: return undefined;
    }
  };
  expr.callee.params.forEach((p, i) => scope.set(p.name, ev(expr.arguments[i])));
  const ret = expr.callee.body.body.find((s) => s.type === "ReturnStatement");
  return ret ? ev(ret.argument) : null;
}

export function findKey(o, key, test, depth = 0) {
  if (!o || typeof o !== "object" || depth > 14) return null;
  if (key in o && test(o[key])) return o[key];
  for (const v of Object.values(o)) {
    const r = findKey(v, key, test, depth + 1);
    if (r) return r;
  }
  return null;
}
