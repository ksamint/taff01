import { expect, it } from "vitest";
import { capacityInputSchema } from "./capacity";

it("accepts every hundredth of an hour through 168 hours", () => {
  for (let i = 0; i <= 16800; i++) {
    const availableHours = i / 100;
    capacityInputSchema.parse({ availableHours });
  }
  for (const availableHours of [-0.01, 0.291, 168.01]) {
    expect(capacityInputSchema.safeParse({ availableHours }).success).toBe(
      false,
    );
  }
});
