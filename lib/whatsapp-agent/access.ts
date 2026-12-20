// Who may change WhatsApp agent configuration. Pure module.
import type { Actor } from "../staff.ts";

/**
 * Owners, admins and break-glass may edit settings, providers, pause the bot
 * and import the FAQ. Every signed-in staff member may read chats and alerts
 * and reply to customers.
 */
export function mayConfigureAgent(actor: Actor): boolean {
  return actor.role === "owner" || actor.role === "admin" || actor.role === "break-glass";
}
