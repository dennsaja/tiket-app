import { db } from "@/lib/db";
import { ticketAssignees } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";

// Check if user has permission to access department chat for this ticket
export async function canUserAccessDepartmentChat(
  userId: string,
  userRole: string,
  ticket: { id: string; assigneeId: string | null }
): Promise<boolean> {
  if (userRole === "noc" || userRole === "owner" || userRole === "admin") return true;
  if (userRole !== "agent") return false;

  // Allowed only if the agent is assigned as primary lead or in ticket_assignees team
  if (ticket.assigneeId === userId) return true;


  const assigned = await db.query.ticketAssignees.findFirst({
    columns: { userId: true },
    where: and(
      eq(ticketAssignees.ticketId, ticket.id),
      eq(ticketAssignees.userId, userId)
    ),
  });

  return Boolean(assigned);
}
