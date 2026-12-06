import {
  type infer as Infer,
  maxLength,
  minLength,
  strictObject,
  string,
} from "zod/mini";
import { idSchema } from "./primitives";

// The organization's time zone (spec workspaces.md WS-TZ). Served by the Rust
// API; generated/organization-settings.json is the contract's JSON Schema.
const timeZone = string().check(minLength(1), maxLength(100));
export const organizationSettingsSchema = strictObject({
  workspaceId: idSchema,
  timeZone,
});
export const organizationSettingsEditSchema = strictObject({ timeZone });
export type OrganizationSettings = Infer<typeof organizationSettingsSchema>;
