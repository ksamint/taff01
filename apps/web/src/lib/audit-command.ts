// The only audit-mode code outside the admin-only panel chunk (spec
// architecture-tooling.md TT-9.12): the search command's event name and the
// keyboard shortcut test. Keep it free of imports.

/** Off until a system administrator commands it; then folded or open. */
export type AuditMode = "off" | "folded" | "open";
/** Window event the admin-only search command sends to toggle audit mode. */
export const AUDIT_COMMAND_EVENT = "taff:audit-mode";
/** Ctrl+Shift+A, or Cmd+Shift+A on a Mac, toggles audit mode. */
export function isAuditShortcut(event: {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}): boolean {
  return (
    event.shiftKey &&
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    event.key.toLowerCase() === "a"
  );
}
