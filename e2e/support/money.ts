/**
 * The amount as the app shows it: the locale's currency format, with US
 * dollars always written "US$" (owner decision 2026-12-06).
 */
export function usd(locale: string, options: Intl.NumberFormatOptions = {}) {
  const format = new Intl.NumberFormat(locale, {
    ...options,
    style: "currency",
    currency: "USD",
  });
  return (amount: number) =>
    format
      .formatToParts(amount)
      .map(({ type, value }) =>
        type === "currency" && value === "$" ? "US$" : value,
      )
      .join("");
}
