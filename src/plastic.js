// Общее для магазинов филамента: понять запрос и отобрать подходящие катушки.
const MATERIALS = [
  ["pctg", /pctg/i], ["petg", /petg|co-?pet|копет/i], ["silk", /silk|шовк|шелк|шёлк/i], ["pla", /\bpla\b|(^|[^а-яіїєґ])пла([^а-яіїєґ]|$)/i],
  ["tpu", /\btpu\b|\bтпу\b/i], ["abs", /\babs\b|\bабс\b/i], ["asa", /\basa\b/i], ["hips", /\bhips\b/i],
];
// [основа в названии, слова в запросе, слово для поиска на сайте]
const COLORS = [
  ["чорн", /ч[ео]рн|black/i, "чорний"], ["біл", /біл(ий|а|е)|бел(ый|ая|ое)|white/i, "білий"], ["сір", /сір|сер(ый|ая|ое)|gr[ae]y/i, "сірий"],
  ["червон", /червон|красн|\bred\b/i, "червоний"], ["син", /син(ій|ий|я)|\bblue\b/i, "синій"], ["блакит", /блакит|голуб/i, "блакитний"],
  ["зелен", /зелен|green/i, "зелений"], ["жовт", /жовт|ж[её]лт|yellow|соняшник|sunflower/i, "жовтий"], ["помаранч", /помаранч|оранж|orange|гарбуз|тыквен|pumpkin/i, "помаранчевий"],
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

// ---- Магазины одной марки (SUNLU3D, Filament24): там есть эффекты, серии и катушки без шпули ----
// [ключ, слова в запросе и в названии]. У украинских слов сравниваем основу.
const EFFECTS = [
  ["wood", /\bwood\b|дерев|древес|\bwalnut\b|горіх|\bорех/i], ["glow", /\bglow\b|luminous|світ(ить|ящ|н)|свет(ит|ящ)|темряв|темнот/i],
  ["rainbow", /rainbow|райду[жг]|радуж|градієнт|градиент|gradient/i], ["multi", /\bdual\b|\btri\b|tri-?colou?r|двоколір|двоколор|двухцвет|триколір|триколор|тр[её]хцвет/i],
  ["galaxy", /galaxy|glitter|блиск[іи]тк|бл[её]стк/i], ["marble", /marble|мармур|мрамор/i],
];
const CLEAR = /прозор|прозрачн|transparent|translucent|\bclear\b/i;
const MATTE = /матов|matte|\bmat\b|\bclassic\b/i; // у SUNLU серия Classic — матовая
const REFILL = /refill|ref[iі]l|р[еэ]ф[іи]л|без (котушк|катушк|шпул)/i;
const SPOOL = /з котушк|с катушк|на (котушц|катушк)|with spool/i;
const word = (w) => new RegExp(`(^|[^a-z0-9+])${w}([^a-z0-9+]|$)`, "i");
const PLUS = /pla\s?\+|pla[ -]?plus|пла\+/i;

// own — слова, которыми называют эту марку и её серии. null — запрос не для этого магазина.
export function readSpoolQuery(query, own) {
  if (/чох(о|л)|чехол|чехл|\bcase\b|плівк|пленк|кле[йя]|труб|сушарк|сушилк|dryer|хотенд|hotend|сопл/i.test(query)) return null;
  const material = MATERIALS.find(([, re]) => re.test(query))?.[0] ?? null;
  const effects = EFFECTS.filter(([, re]) => re.test(query)).map(([k]) => k);
  const clear = CLEAR.test(query);
  const known = (w) => [NOISE, own, REFILL, CLEAR, MATTE, /^(with|in|the|dark|silk|plus|color|colour|\d+(kg|g|mm|a))$/].some((re) => re.test(w))
    || [...MATERIALS, ...COLORS, ...EFFECTS].some(([, re]) => re.test(w));
  const words = query.toLowerCase().match(/[a-z0-9]*[a-z][a-z0-9]*/g) ?? [];
  if (words.some((w) => !known(w))) return null;
  if (!material && !effects.length && !FILAMENT.test(query)) return null;
  return {
    material: material ?? (effects.length ? "pla" : null), effects, clear,
    colors: COLORS.filter(([stem, re]) => stem !== "прозор" && re.test(query)),
    matte: MATTE.test(query), basic: /\bbasic\b|обычн|звичайн/i.test(query), plus: PLUS.test(query), refill: REFILL.test(query), spool: !REFILL.test(query) && SPOOL.test(query),
    fiber: /-?\b(cf|gf)\b|карбон|carbon/i.test(query), shore: query.match(/\b(\d{2})\s?a\b/i)?.[1] ?? null,
  };
}

// null — не подходит; иначе число: чем меньше, тем ближе к запросу.
export function spoolFit(title, want) {
  const found = MATERIALS.find(([, re]) => re.test(title))?.[0];
  // Двухцветные и дерево — тоже PLA; silk просят отдельно, но «двухцветный PLA» бывает только шёлковым.
  const multi = want.effects.includes("multi");
  if (want.material && found !== want.material && !(multi && want.material === "pla" && found === "silk")) return null;
  const has = EFFECTS.filter(([, re]) => re.test(title)).map(([k]) => k);
  if (want.effects.some((e) => !has.includes(e))) return null;
  if (want.clear && !CLEAR.test(title)) return null;
  if (want.colors.some(([stem, re]) => !title.toLowerCase().includes(stem) && !re.test(title))) return null;
  if (want.matte && !MATTE.test(title)) return null;
  if (want.plus && !PLUS.test(title)) return null;
  if (want.shore && !word(`${want.shore}a`).test(title)) return null;
  const refill = REFILL.test(title);
  if ((want.refill && !refill) || (want.spool && refill)) return null;
  if (/\b(cf|gf)\d*\b/i.test(title) !== want.fiber) return null;
  // Не просили эффект, прозрачность или PLA+ — такие катушки показываем после обычных.
  const colored = want.clear && !want.colors.length && !/безбарвн|\bclear\b|— прозорий/i.test(title);
  const other = want.basic && (!/\bbasic\b/i.test(title) || MATTE.test(title));
  return (colored ? 1 : 0) + (other ? 1 : 0) + has.filter((e) => !want.effects.includes(e)).length * 2 + (!want.clear && CLEAR.test(title) ? 2 : 0) + (!want.plus && PLUS.test(title) ? 1 : 0);
}

export const pickSpools = (offers, want, { min, max, limit }) => {
  const inside = (p) => (min == null && max == null) || (p != null && (min == null || p >= min) && (max == null || p <= max));
  const found = offers.flatMap((o) => {
    const far = spoolFit(o.title, want);
    return far == null || !inside(o.price) ? [] : [{ o: { ...o, exact: true }, far }];
  }).sort((a, b) => b.o.available - a.o.available || a.far - b.far || a.o.price - b.o.price);
  return { total: found.length, offers: found.slice(0, limit).map((x) => x.o) };
};
