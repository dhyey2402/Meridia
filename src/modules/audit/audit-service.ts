import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/database/prisma";

export async function recordAuditLog(args: {
  companyId: string;
  userId?: string | null;
  entityType: string;
  entityId: string;
  action: string;
  summary: string;
  metadata?: Prisma.InputJsonValue;
  tx?: Prisma.TransactionClient;
}): Promise<void> {
  const client = args.tx ?? prisma;
  await client.auditLog.create({
    data: {
      companyId: args.companyId,
      userId: args.userId ?? null,
      entityType: args.entityType,
      entityId: args.entityId,
      action: args.action,
      summary: args.summary,
      ...(args.metadata !== undefined ? { metadataJson: args.metadata } : {}),
    },
  });
}
