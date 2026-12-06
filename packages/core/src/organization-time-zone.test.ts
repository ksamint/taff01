import { expect, test } from "vitest";
import { organizationTimeZone } from "./actor-timezone";

test("a new organization takes its creator's named zone, else UTC", () => {
  expect(organizationTimeZone("Asia/Hong_Kong")).toBe("Asia/Hong_Kong");
  expect(organizationTimeZone("asia/shanghai")).toBe("Asia/Shanghai");
  expect(organizationTimeZone("UTC")).toBe("UTC");
  for (const zone of ["+08:00", "-0500", "Mars/Olympus", ""])
    expect(organizationTimeZone(zone)).toBe("UTC");
});
