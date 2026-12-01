import { AuditLog, DeletedRecord, IAuditLog, IDeletedRecord } from './audit.model';

export class AuditService {
  static async log(params: {
    action: IAuditLog['action'];
    entityType: string;
    entityId: string;
    userId?: string;
    userName?: string;
    userRole?: string;
    beforeData?: any;
    afterData?: any;
    metadata?: Record<string, any>;
  }): Promise<void> {
    try {
      await AuditLog.create({
        ...params,
        entityId: String(params.entityId || 'UNKNOWN'),
        timestamp: new Date(),
      });
    } catch (err) {
      console.warn('AuditLog write warning:', err);
    }
  }

  static async markDeleted(
    entityType: IDeletedRecord['entityType'],
    entityId: string,
    deletedBy?: string,
    metadata?: Record<string, any>
  ): Promise<void> {
    const cleanId = String(entityId || '').trim();
    if (!cleanId) return;
    try {
      await DeletedRecord.findOneAndUpdate(
        { entityType, entityId: cleanId },
        {
          $set: {
            entityType,
            entityId: cleanId,
            deletedBy: deletedBy || 'System',
            deletedAt: new Date(),
            metadata: metadata || {},
          },
        },
        { upsert: true, new: true }
      );
    } catch (err) {
      console.warn('DeletedRecord tombstone warning:', err);
    }
  }

  static async isDeleted(entityType: IDeletedRecord['entityType'], entityId: string): Promise<boolean> {
    const cleanId = String(entityId || '').trim();
    if (!cleanId) return false;
    try {
      const found = await DeletedRecord.exists({ entityType, entityId: cleanId });
      return Boolean(found);
    } catch {
      return false;
    }
  }

  static async getDeletedIds(entityType: IDeletedRecord['entityType']): Promise<Set<string>> {
    try {
      const rows = await DeletedRecord.find({ entityType }).select('entityId').lean();
      const ids = new Set<string>();
      rows.forEach((r: any) => {
        const raw = String(r.entityId || '').trim();
        if (raw) {
          ids.add(raw);
          ids.add(raw.toLowerCase());
        }
      });
      return ids;
    } catch {
      return new Set();
    }
  }
}
