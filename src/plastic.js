// Общее для магазинов филамента: понять запрос и отобрать подходящие катушки.
const MATERIALS = [
  ["pctg", /pctg/i], ["petg", /petg|co-?pet|копет/i], ["silk", /silk|шовк|шелк|шёлк/i], ["pla", /\bpla\b|(^|[^а-яіїєґ])пла([^а-яіїєґ]|$)/i],
  ["tpu", /\btpu\b|\bтпу\b/i], ["abs", /\babs\b|\bабс\b/i], ["asa", /\basa\b/i], ["hips", /\bhips\b/i],
];
// [основа в названии, слова в запросе, слово для поиска на сайте]
const COLORS = [
  ["чорн", /ч[ео]рн|black/i, "чорний"], ["біл", /біл(ий|а|е)|бел(ый|ая|ое)|white/i, "білий"], ["сір", /сір|сер(ый|ая|ое)|gr[ae]y/i, "сірий"],
  ["червон", /червон|красн|\bred\b/i, "червоний"], ["син", /син(ій|ий|я)|\bblue\b/i, "синій"], ["блакит", /блакит|голуб/i, "блакитний"],
  ["зелен", /зелен|green/i, "зелений"], ["жовт", /жовт|ж[её]лт|yellow/i, "жовтий"], ["помаранч", /помаранч|оранж|orange/i, "помаранчевий"],
  ["рожев", /рожев|розов|pink/i, "рожевий"], ["фіолет", /ф[іи]олет|purple|violet/i, "фіолетовий"], ["коричнев", /коричнев|brown/i, "коричневий"],
  ["прозор", /прозор|прозрачн|transparent|clear/i, "прозорий"], ["беж", /беж|beige/i, "бежевий"], ["бордов", /бордов/i, "бордовий"],
];
const NOISE = /^(filament|3d|mm|kg|g|refill|spool|basic|plus|pro|hf|cf|gf|matte|for|printer|1|75|175|0|85|a1|mini|v?\d+)$/i;
const OWN = /^(3dplast|monofilament|mono)$/i;
const FILAMENT = /f[iі]lament|ф[иі]ламент|для 3[dд]|пластик.*(3[dд]|принтер|друк|печат)/i;

// null — запрос не про филамент или про другую марку: магазин опрашивать незачем.
export function readPlasticQuery(query) {
  const material = MATERIALS.find(([, re]) => re.test(query))?.[0] ?? null;
  if (!material && !FILAMENT.test(query)) return null;
  const colors = COLORS.filter(([, re]) => re.test(query));
  const foreign = (query.toLowerCase().match(/[a-z][a-z0-9]*/g) ?? []).filter(
    (w) => !NOISE.test(w) && !OWN.test(w) && !MATERIALS.some(([, re]) => re.test(w)) && !COLORS.some(([, re]) => re.test(w)),
  );
  if (foreign.length) return null;
  // Телефонный чехол из TPU — не катушка пластика.
  if (/чох(о|л)|чехол|чехл|case|плівк|пленк|кле[йя]|труб/i.test(query)) return null;
  return { material, colors, fiber: /-?\b(cf|gf)\b|карбон|carbon/i.test(query), matte: /matt?e?\b|матов/i.test(query) };
}

export function fits(title, want) {
  const t = title.toLowerCase();
  const found = MATERIALS.find(([, re]) => re.test(t))?.[0];
  if (want.material && found !== want.material) return false;
  if (want.colors.length && !want.colors.some(([stem]) => t.includes(stem))) return false;
  if (want.matte && !/мат/.test(t)) return false;
  // Наполненный волокном пластик требует закалённого сопла: показываем, только если просили.
  return /\b(cf|gf)\d*\b/.test(t) === want.fiber;
}

export const kilos = (title) => {
  const m = title.match(/(\d+(?:[.,]\d+)?)\s*кг/i);
  return m ? Number(m[1].replace(",", ".")) : null;
};
export const withPerKg = (o) => {
  const kg = kilos(o.title);
  return { ...o, exact: true, perKg: kg && kg !== 1 && o.price ? o.price / kg : null };
};
