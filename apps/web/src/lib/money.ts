/// <reference lib="es2023.intl" />

/**
 * Money in `currency`, formatted for `locale`. US dollars always read "US$",
 * as Chinese already writes them, so they never look like HK$ or another
 * dollar beside them (owner decision 2026-12-06).
 */
export function formatMoney(
  amount: Parameters<Intl.NumberFormat["formatToParts"]>[0],
  locale: string,
  currency: string,
  options: Intl.NumberFormatOptions = {},
): string {
  const parts = new Intl.NumberFormat(locale, {
    ...options,
    style: "currency",
    currency,
  }).formatToParts(amount);
  return parts
    .map((part) =>
      part.type === "currency" && currency === "USD" && part.value === "$"
        ? "US$"
        : part.value,
    )
    .join("");
}
