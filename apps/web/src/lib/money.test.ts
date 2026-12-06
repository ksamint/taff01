import { expect, test } from "vitest";
import { formatAgentCost } from "./agent-cost";
import { formatMoney } from "./money";

test("US dollars read US$ in every language", () => {
  for (const locale of ["en", "en-US", "zh-CN", "zh-HK"]) {
    expect(formatMoney(1.5, locale, "USD")).toContain("US$");
    expect(formatAgentCost(0, locale)).toMatch(/^US\$\s?0\.00$/);
  }
  expect(formatMoney(-2, "en", "USD")).toBe("-US$2.00");
});

test("other currencies keep their own symbols", () => {
  expect(formatMoney(1.5, "en", "HKD")).toBe("HK$1.50");
  expect(formatMoney(1.5, "en", "CNY")).toBe("CN¥1.50");
  expect(formatMoney(1.5, "en", "EUR")).toBe("€1.50");
});
