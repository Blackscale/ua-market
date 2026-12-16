import { getJson, SourceError } from "./http.js";

// Тарифы NP Shopping, USD: до 0,5 / 1 / 1,5 / 2 кг, далее за каждые 0,5 кг в посылках 2–5 и 5–30 кг.
// Источник: npshopping.com/faq/article/skilki-koshtuie-dostavka-v-np-shopping
export const CHECKED = "17.12.2026";
const CHEAP = [6, 8, 10, 11, 1.6, 1.5];
const TARIFFS = {
  usa: ["США (склад New Jersey)", 8, 15, 18, 22, 4.6, 4], usa_delaware: ["США (склад Delaware, без налога штата)", 9, 17, 21, 26, 5.6, 5],
  uk: ["Великобритания", 7, 12, 15, 18, 4, 2.5], germany: ["Германия", 6, 9, 10.5, 14, 3.5, 1.5], poland: ["Польша", 6, 8, 9.9, 13.2, 3.3, 1.5],
  italy: ["Италия", 6, 10, 12, 16, 4, 2.1], france: ["Франция", 6, 9, 10.5, 14, 2.45, 1.5], spain: ["Испания", 6, 10, 12, 16, 4, 2.45],
  czechia: ["Чехия", 6, 8, 10, 11, 2, 1.5], china: ["Китай", 10, 15, 22.5, 30, 7.5, 7.5], canada: ["Канада", 25, 35, 40, 45, 9.5, 7.2],
  slovakia: ["Словакия", ...CHEAP], hungary: ["Венгрия", ...CHEAP], romania: ["Румыния", ...CHEAP], latvia: ["Латвия", ...CHEAP], lithuania: ["Литва", ...CHEAP], estonia: ["Эстония", ...CHEAP],
};
const US_DANGEROUS = [9, 16.5, 24, 29, 7, 5.5];
export const COUNTRIES = Object.keys(TARIFFS);

export function shippingUsd(country, kg, dangerous = false) {
  const t = dangerous && country.startsWith("usa") ? US_DANGEROUS : TARIFFS[country].slice(1);
  const steps = Math.max(1, Math.ceil(Number((kg / 0.5).toFixed(6)))); // каждые неполные 0,5 кг считаются полными
  if (steps > 60) throw new SourceError("NP Shopping: тарифы известны для посылок до 30 кг");
  return steps <= 4 ? t[steps - 1] : steps * (steps <= 10 ? t[4] : t[5]);
}

export async function getRates() {
  const list = await getJson("https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?json");
  return (cc) => {
    const r = cc === "UAH" ? 1 : list.find((x) => x.cc === cc)?.rate;
    if (!r) throw new SourceError(`Нет курса НБУ для валюты ${cc}`);
    return r;
  };
}

// Пошлина 10% и НДС 20% берутся только с части цены сверх 150 €.
export function dutyAndVat(goodsUah, eur) {
  const over = Math.max(0, goodsUah - 150 * eur);
  return over * 0.1 + over * 1.1 * 0.2;
}

export async function landedCost({ price, currency, country, weight_kg: kg, shop_delivery: shop = 0, dangerous = false }) {
  const rate = await getRates();
  const goods = price * rate(currency), inner = shop * rate(currency), ship = shippingUsd(country, kg, dangerous) * rate("USD");
  const tax = dutyAndVat(goods, rate("EUR"));
  const g = (n) => `${Math.round(n).toLocaleString("ru-RU").replace(/\u00a0/g, " ")} ₴`;
  return [
    `# ${TARIFFS[country][0]}, ${kg} кг${dangerous ? ", опасный груз" : ""}`,
    `- Товар: ${price} ${currency} = ${g(goods)}`,
    shop ? `- Доставка магазина до склада: ${g(inner)}` : "- Доставка магазина до склада: не учтена, добавьте, если платная",
    `- NP Shopping: $${shippingUsd(country, kg, dangerous).toFixed(2)} = ${g(ship)}`,
    tax ? `- Пошлина 10% и НДС 20% с суммы сверх 150 €: около ${g(tax)}` : "- Пошлина и НДС: 0 ₴, товар не дороже 150 €",
    `**Итого около ${g(goods + inner + ship + tax)}**`,
    `Курс НБУ, банк спишет больше на 1–3%. Тарифы проверены ${CHECKED}. Вес считайте с упаковкой.${country.startsWith("usa") ? " Для США тариф зависит ещё и от категории товара; литиевые батареи, павербанки и зарядные станции — опасный груз." : ""}`,
  ].join("\n");
}
