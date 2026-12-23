import { db } from '../db/index.ts';
import { auditLogs } from '../db/schema.ts';

export async function logAudit(params: {
  schoolId?: number | null;
  userId?: number | null;
  userEmail?: string | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  details?: Record<string, unknown>;
}) {
  try {
    await db.insert(auditLogs).values({
      schoolId: params.schoolId ?? null,
      userId: params.userId ?? null,
      userEmail: params.userEmail ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId != null ? String(params.entityId) : null,
      details: params.details ?? {},
    });
  } catch (error) {
    console.error('Audit log write failed:', error);
  }
}
