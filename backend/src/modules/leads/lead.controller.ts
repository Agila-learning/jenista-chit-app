import { Request, Response, NextFunction } from 'express';
import { WebsiteLeadModel } from './lead.model';
import { AuditService } from '../audit/audit.service';

export class LeadController {
  static async getLeads(req: Request, res: Response, next: NextFunction) {
    try {
      const deletedIds = await AuditService.getDeletedIds('LEAD');
      const leads = await WebsiteLeadModel.find().sort({ createdAt: -1 }).lean();
      const filtered = leads
        .filter((l: any) => !deletedIds.has(String(l.id)) && !deletedIds.has(String(l._id)))
        .map((l: any) => ({
          id: l.id || String(l._id),
          fullName: l.fullName,
          firstName: l.firstName || (l.fullName || '').split(' ')[0] || 'Lead',
          lastName: l.lastName || (l.fullName || '').split(' ').slice(1).join(' '),
          phone: l.phone,
          email: l.email || '',
          message: l.message || '',
          interestedPlan: l.interestedPlan || 'Auction Chit Plan',
          submittedAt: l.submittedAt || l.createdAt || new Date().toISOString(),
          status: l.status || 'NEW',
          convertedCustomerId: l.convertedCustomerId,
          notes: l.notes,
          source: l.source || 'website',
        }));

      res.status(200).json({ success: true, data: filtered });
    } catch (error) {
      next(error);
    }
  }

  static async createLead(req: Request, res: Response, next: NextFunction) {
    try {
      const body = req.body || {};
      const fullName = String(body.fullName || `${body.firstName || ''} ${body.lastName || ''}`).trim();
      const phoneRaw = String(body.phone || '').replace(/\D/g, '');
      const phone = phoneRaw.length >= 10 ? phoneRaw.slice(-10) : String(body.phone || '').trim();
      if (!fullName || !phone) {
        res.status(400).json({ success: false, message: 'fullName and phone are required' });
        return;
      }

      const id = String(body.id || `LEAD-${Date.now().toString().slice(-5)}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`);
      if (await AuditService.isDeleted('LEAD', id)) {
        res.status(200).json({ success: true, ignored: true, message: 'Lead was previously deleted' });
        return;
      }

      const parts = fullName.split(/\s+/);
      const created = await WebsiteLeadModel.findOneAndUpdate(
        { $or: [{ id }, ...(phone.length >= 10 ? [{ phone }] : [])] },
        {
          $setOnInsert: {
            id,
            submittedAt: body.submittedAt || new Date().toISOString(),
          },
          $set: {
            fullName,
            firstName: body.firstName || parts[0] || 'Lead',
            lastName: body.lastName || parts.slice(1).join(' '),
            phone,
            email: body.email || '',
            message: body.message || '',
            interestedPlan: body.interestedPlan || 'Auction Chit Plan',
            status: body.status || 'NEW',
            convertedCustomerId: body.convertedCustomerId,
            notes: body.notes,
            source: body.source || 'website',
          },
        },
        { upsert: true, new: true }
      );

      res.status(201).json({ success: true, data: created });
    } catch (error) {
      next(error);
    }
  }

  static async updateLead(req: Request, res: Response, next: NextFunction) {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const isObj = /^[0-9a-fA-F]{24}$/.test(id);
      const updated = await WebsiteLeadModel.findOneAndUpdate(
        isObj ? { $or: [{ id }, { _id: id }] } : { id },
        { $set: req.body || {} },
        { new: true }
      );
      if (!updated) {
        res.status(404).json({ success: false, message: 'Lead not found' });
        return;
      }
      res.status(200).json({ success: true, data: updated });
    } catch (error) {
      next(error);
    }
  }

  static async deleteLead(req: Request, res: Response, next: NextFunction) {
    try {
      const id = decodeURIComponent(String(req.params.id || '')).trim();
      const isObj = /^[0-9a-fA-F]{24}$/.test(id);
      const deleted = await WebsiteLeadModel.findOneAndDelete(
        isObj ? { $or: [{ id }, { _id: id }] } : { id }
      );
      await AuditService.markDeleted('LEAD', id, 'Admin');
      if (deleted?.id) await AuditService.markDeleted('LEAD', deleted.id, 'Admin');
      res.status(200).json({ success: true, message: 'Lead deleted', data: deleted });
    } catch (error) {
      next(error);
    }
  }
}
