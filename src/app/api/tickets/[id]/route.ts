import { NextRequest, NextResponse } from "next/server";
import { validateClassification } from "@/lib/tickets/validate-classification";
import { auth } from "@/lib/auth";
import { getAuthUser } from "@/lib/auth/get-user";
import { db } from "@/lib/db";
import {
  tickets,
  ticketStatusHistory,
  ticketAssignmentHistory,
  users,
} from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { updateTicketSchema, changeStatusSchema, assignTicketSchema } from "@/lib/validations";
import { errorResponse } from "@/lib/api/helpers";
import { createAuditLog, getClientIp } from "@/lib/audit";
import {
  notifyTicketAssigned,
  notifyStatusChange,
  notifyTicketDetailsUpdated,
} from "@/lib/notifications";
import { notificationBus } from "@/lib/notifications/bus";
import { applySlaPolicyToTicket } from "@/lib/sla";
import { canAccessTicket, canModifyTicket } from "@/lib/auth/helpers";

// GET /api/tickets/[id] — get ticket detail
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const currentUser = await getAuthUser(req);
  if (!currentUser) return errorResponse("Unauthorized", 401);

  const { id } = await params;
  const userRole = currentUser.role;
  const userId = currentUser.id;

  try {
    const ticket = await db.query.tickets.findFirst({
      where: eq(tickets.id, id),
      with: {
        requester: {
          columns: {
            id: true, name: true, email: true, avatarUrl: true, role: true,
            phone: true, createdAt: true,
          },
        },
        assignee: {
          columns: { id: true, name: true, email: true, avatarUrl: true, role: true, phone: true },
        },
        assignees: {
          with: {
            user: {
              columns: { id: true, name: true, email: true, avatarUrl: true, role: true, phone: true },
            },
          },
        },
        workReports: {
          with: {
            technician: {
              columns: { id: true, name: true, avatarUrl: true, phone: true },
            },
          },
          orderBy: (wr, { desc }) => [desc(wr.createdAt)],
        },
        department: true,
        category: true,
        subcategory: true,
        slaPolicy: true,
        tags: { with: { tag: true } },
        messages: {
          where: (msg, { eq, isNull, and }) => and(isNull(msg.deletedAt), userRole === "user" ? eq(msg.type, "public") : undefined),
          with: {
            author: {
              columns: { id: true, name: true, email: true, avatarUrl: true, role: true },
            },
            attachments: {
              columns: { storagePath: false, storedName: false },
              where: (att, { eq, and }) => and(eq(att.ticketId, id), eq(att.isDeleted, false)),
            },
          },
          orderBy: (msg, { asc }) => [asc(msg.createdAt)],
        },
        attachments: {
          columns: { storagePath: false, storedName: false },
              where: (att, { eq, and }) => and(eq(att.ticketId, id), eq(att.isDeleted, false)),
        },
        statusHistory: {
          with: {
            changedBy: {
              columns: { id: true, name: true, email: true },
            },
          },
          orderBy: (h, { desc }) => [desc(h.createdAt)],
        },
        assignmentHistory: {
          with: {
            fromAgent: { columns: { id: true, name: true, email: true } },
            toAgent: { columns: { id: true, name: true, email: true } },
            assignedBy: { columns: { id: true, name: true, email: true } },
          },
          orderBy: (h, { desc }) => [desc(h.createdAt)],
        },
      },
    });

    if (!ticket) return errorResponse("Ticket not found", 404);
    if (ticket.deletedAt) return errorResponse("Ticket not found", 404);

    // Authorization check
    if (
      !canAccessTicket(userRole, userId, ticket.requesterId, ticket.assigneeId)
    ) {
      return errorResponse("Forbidden", 403);
    }

    const teamAccess = ["noc", "owner", "admin"].includes(userRole) ||
      (userRole === "agent" && (ticket.assigneeId === userId || ticket.assignees.some(member => member.userId === userId)));
    const messages = ticket.messages.filter(message => teamAccess || message.type === "public");
    const visibleIds = new Set(messages.map(message => message.id));
    return NextResponse.json({ ...ticket, messages, attachments: ticket.attachments.filter(file => !file.messageId || visibleIds.has(file.messageId)) });
  } catch (error: any) {
    console.error(`[GET /api/tickets/${id}] Error:`, error);
    return errorResponse(error.message || "Failed to load ticket details", 500);
  }
}

// PATCH /api/tickets/[id] — update ticket
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const currentUser = await getAuthUser(req);
  if (!currentUser) return errorResponse("Unauthorized", 401);

  const { id } = await params;
  const userRole = currentUser.role;
  const userId = currentUser.id;

  const ticket = await db.query.tickets.findFirst({
    where: eq(tickets.id, id),
  });

  if (!ticket || ticket.deletedAt) return errorResponse("Ticket not found", 404);

  // Authorization
  if (!canModifyTicket(userRole, userId, ticket.requesterId, ticket.assigneeId)) {
    return errorResponse("Forbidden", 403);
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }

  const parsed = updateTicketSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(
      `Validation error: ${parsed.error.issues.map((i) => i.message).join(", ")}`,
      422
    );
  }

  const data = parsed.data;
  if (data.categoryId !== undefined || data.subcategoryId !== undefined || data.ticketType !== undefined) {
    const classificationError = await validateClassification(data.ticketType ?? ticket.ticketType,
      data.categoryId !== undefined ? data.categoryId : ticket.categoryId,
      data.subcategoryId !== undefined ? data.subcategoryId : data.categoryId !== undefined && data.categoryId !== ticket.categoryId ? null : ticket.subcategoryId);
    if (classificationError) return errorResponse(classificationError, 422);
  }
  const updates: Record<string, any> = { updatedAt: new Date() };

  if (data.ticketType !== undefined) updates.ticketType = data.ticketType;
  if (data.title !== undefined) updates.title = data.title;
  if (data.description !== undefined) updates.description = data.description;
  if (data.priority !== undefined) updates.priority = data.priority;
  if (data.departmentId !== undefined) updates.departmentId = data.departmentId;
  if (data.categoryId !== undefined) updates.categoryId = data.categoryId;
  if (data.categoryId !== undefined && data.categoryId !== ticket.categoryId && data.subcategoryId === undefined) updates.subcategoryId = null;
  if (data.subcategoryId !== undefined) updates.subcategoryId = data.subcategoryId;
  if (data.specData !== undefined) updates.specData = data.specData;
  if (data.reporterName !== undefined) updates.reporterName = data.reporterName?.trim() || null;
  if (data.reporterPhone !== undefined) updates.reporterPhone = data.reporterPhone?.trim() || null;
  if (data.reporterAddress !== undefined) updates.reporterAddress = data.reporterAddress?.trim() || null;
  if (data.reporterMapUrl !== undefined) updates.reporterMapUrl = data.reporterMapUrl?.trim() || null;

  // Handle multi-assignee update if provided
  if (data.assigneeIds !== undefined) {
    const rawAssignees = Array.isArray(data.assigneeIds) ? data.assigneeIds.filter(Boolean) : [];
    const leadId = data.leadAssigneeId || (rawAssignees.length > 0 ? rawAssignees[0] : null);
    
    // Replace assignees in DB
    const { ticketAssignees } = await import("@/lib/db/schema");
    await db.delete(ticketAssignees).where(eq(ticketAssignees.ticketId, id));

    if (rawAssignees.length > 0) {
      await db.insert(ticketAssignees).values(
        rawAssignees.map((techId) => ({
          ticketId: id,
          userId: techId,
          isLead: techId === leadId,
        }))
      );
    }

    updates.assigneeId = leadId;
    if (leadId && (ticket.status === "open" || !ticket.assigneeId)) {
      updates.status = "assigned";
    }

    if (leadId !== ticket.assigneeId) {
      await db.insert(ticketAssignmentHistory).values({
        ticketId: id,
        fromAgentId: ticket.assigneeId,
        toAgentId: leadId,
        assignedById: userId,
        reason: data.reason || "Technicians team updated",
      });

      for (const techId of rawAssignees) {
        notifyTicketAssigned(
          id,
          ticket.ticketNumber,
          ticket.title,
          techId,
          {
            ticketType: ticket.ticketType,
            priority: ticket.priority,
            reporterName: ticket.reporterName,
            reporterPhone: ticket.reporterPhone,
            reporterAddress: ticket.reporterAddress,
            isLead: techId === leadId,
          }
        ).catch(() => {});
      }
    }
  } else if (data.assigneeId !== undefined) {
    const prevAssigneeId = ticket.assigneeId;
    updates.assigneeId = data.assigneeId;

    if (data.assigneeId !== prevAssigneeId) {
      if (data.assigneeId && ticket.status === "open") {
        updates.status = "assigned";
      }

      await db.insert(ticketAssignmentHistory).values({
        ticketId: id,
        fromAgentId: prevAssigneeId,
        toAgentId: data.assigneeId,
        assignedById: userId,
        reason: data.reason,
      });

      if (data.assigneeId) {
        await notifyTicketAssigned(
          id,
          ticket.ticketNumber,
          ticket.title,
          data.assigneeId,
          {
            ticketType: ticket.ticketType,
            priority: ticket.priority,
            reporterName: ticket.reporterName,
            reporterPhone: ticket.reporterPhone,
            reporterAddress: ticket.reporterAddress,
            isLead: true,
          }
        );
      }

      await createAuditLog({
        actorId: userId,
        actorEmail: currentUser.email,
        action: prevAssigneeId ? "ticket_reassigned" : "ticket_assigned",
        targetType: "ticket",
        targetId: id,
        metadata: { fromAgentId: prevAssigneeId, toAgentId: data.assigneeId },
        ipAddress: getClientIp(req),
      });
    }
  }

  // Handle status change
  if (data.status !== undefined && data.status !== ticket.status) {
    updates.status = data.status;

    if (data.status === "resolved") {
      updates.resolvedAt = new Date();
      updates.slaResolvedAt = new Date();
      if (data.resolution) updates.resolution = data.resolution;
    }
    if (data.status === "closed") {
      updates.closedAt = new Date();
    }

    await db.insert(ticketStatusHistory).values({
      ticketId: id,
      fromStatus: ticket.status,
      toStatus: data.status,
      changedById: userId,
      reason: data.reason,
    });

    // Notify requester and team of status change
    await notifyStatusChange(
      id,
      ticket.ticketNumber,
      ticket.title,
      data.status,
      ticket.requesterId,
      currentUser.name || "Staff",
      userId
    ).catch(() => {});

    await createAuditLog({
      actorId: userId,
      actorEmail: currentUser.email,
      action: "ticket_status_changed",
      targetType: "ticket",
      targetId: id,
      metadata: { from: ticket.status, to: data.status, reason: data.reason },
      ipAddress: getClientIp(req),
    });
  }

  // Handle priority change
  if (data.priority !== undefined && data.priority !== ticket.priority) {
    await applySlaPolicyToTicket(id, data.priority, updates.departmentId ?? ticket.departmentId, ticket.createdAt);

    await createAuditLog({
      actorId: userId,
      actorEmail: currentUser.email,
      action: "ticket_priority_changed",
      targetType: "ticket",
      targetId: id,
      metadata: { from: ticket.priority, to: data.priority },
      ipAddress: getClientIp(req),
    });
  }

  const [updated] = await db
    .update(tickets)
    .set(updates)
    .where(eq(tickets.id, id))
    .returning();

  // If ticket details (title, description, priority, address, map url, etc.) were updated without a status change, notify assigned technicians
  const detailKeys = [
    "title",
    "description",
    "priority",
    "ticketType",
    "reporterName",
    "reporterPhone",
    "reporterAddress",
    "reporterMapUrl",
    "departmentId",
    "categoryId",
  ];
  const changedDetailKeys = detailKeys.filter(
    (k) => (data as any)[k] !== undefined && (data as any)[k] !== (ticket as any)[k]
  );

  if (changedDetailKeys.length > 0 && (data.status === undefined || data.status === ticket.status)) {
    const labelMap: Record<string, string> = {
      title: "Judul",
      description: "Deskripsi",
      priority: "Prioritas",
      ticketType: "Tipe Tiket",
      reporterName: "Nama Pelapor",
      reporterPhone: "Telepon Pelapor",
      reporterAddress: "Alamat Lokasi",
      reporterMapUrl: "Link Google Maps",
      departmentId: "Departemen",
      categoryId: "Kategori",
    };
    const changedLabels = changedDetailKeys.map((k) => labelMap[k] || k).join(", ");
    await notifyTicketDetailsUpdated(
      id,
      updated.ticketNumber,
      updated.title,
      currentUser.name || "Admin",
      userId,
      `Memperbarui ${changedLabels}`
    ).catch(() => {});
  }

  await createAuditLog({
    actorId: userId,
    actorEmail: currentUser.email,
    action: "ticket_updated",
    targetType: "ticket",
    targetId: id,
    metadata: { changes: Object.keys(data) },
    ipAddress: getClientIp(req),
  });

  notificationBus.emitSystemEvent({
    action: "ticket_updated",
    ticketId: id,
    ticketNumber: updated.ticketNumber,
    status: updated.status,
    actorId: userId,
    actorName: currentUser.name || "Staff",
    timestamp: new Date().toISOString(),
  });

  return NextResponse.json(updated);
}

// DELETE /api/tickets/[id] — soft delete (admin only)
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const currentUser = await getAuthUser(req);
  if (!currentUser) return errorResponse("Unauthorized", 401);

  const userRole = currentUser.role;
  if (!["noc", "owner", "admin"].includes(userRole)) {
    return errorResponse("Forbidden", 403);
  }

  const { id } = await params;

  const ticket = await db.query.tickets.findFirst({
    where: eq(tickets.id, id),
  });

  if (!ticket || ticket.deletedAt) return errorResponse("Ticket not found", 404);

  await db
    .update(tickets)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(eq(tickets.id, id));

  await createAuditLog({
    actorId: currentUser.id,
    actorEmail: currentUser.email,
    action: "ticket_updated",
    targetType: "ticket",
    targetId: id,
    metadata: { action: "soft_delete" },
    ipAddress: getClientIp(req),
  });

  notificationBus.emitSystemEvent({
    action: "ticket_deleted",
    ticketId: id,
    ticketNumber: ticket.ticketNumber,
    actorId: currentUser.id,
    actorName: currentUser.name || "Admin",
    timestamp: new Date().toISOString(),
  });

  return NextResponse.json({ success: true });
}
