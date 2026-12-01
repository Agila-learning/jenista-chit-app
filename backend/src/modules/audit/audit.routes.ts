import { Router, Request, Response, NextFunction } from 'express';
import { AuditLog, DeletedRecord } from './audit.model';

const router = Router();

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { action, entityType, entityId, limit = '100' } = req.query;
    const filter: any = {};
    if (action) filter.action = String(action);
    if (entityType) filter.entityType = String(entityType);
    if (entityId) filter.entityId = String(entityId);

    const logs = await AuditLog.find(filter)
      .sort({ timestamp: -1 })
      .limit(Math.min(Number(limit) || 100, 500))
      .lean();
    res.status(200).json({ success: true, data: logs });
  } catch (error) {
    next(error);
  }
});

router.get('/deleted/:entityType', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const entityType = String(req.params.entityType || '').toUpperCase();
    const rows = await DeletedRecord.find({ entityType: entityType as any }).select('entityId deletedAt').lean();
    res.status(200).json({ success: true, data: rows.map((r: any) => r.entityId) });
  } catch (error) {
    next(error);
  }
});

export default router;
