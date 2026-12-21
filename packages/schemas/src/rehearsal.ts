import {
  array,
  type infer as Infer,
  int,
  minimum,
  nullable,
  strictObject,
  enum as zodEnum,
} from "zod/mini";
import { idSchema } from "./primitives";

export const rehearsalCommandSchema = zodEnum([
  "start",
  "claim",
  "reserve",
  "settle",
  "disconnect",
  "reconcile",
  "pause",
  "resume",
  "cancel",
  "submit",
  "approve",
  "approveMemory",
  "rejectMemory",
  "finish",
  "acceptReport",
  "read",
]);
const count = int().check(minimum(0));
export const rehearsalInputSchema = strictObject({
  workspaceId: idSchema,
  id: idSchema,
  version: count,
  command: rehearsalCommandSchema,
});
export const rehearsalSchema = strictObject({
  id: idSchema,
  version: int().check(minimum(1)),
  status: zodEnum([
    "queued",
    "running",
    "paused",
    "reconcile",
    "needsReview",
    "accepted",
    "cancelled",
    "reportQueued",
    "reportReview",
    "completed",
  ]),
  executor: nullable(zodEnum(["external", "managed"])),
  attempt: count,
  spentMicros: count,
  reservedMicros: count,
  actions: array(rehearsalCommandSchema),
});
export type Rehearsal = Infer<typeof rehearsalSchema>;
export type RehearsalCommand = Infer<typeof rehearsalCommandSchema>;
