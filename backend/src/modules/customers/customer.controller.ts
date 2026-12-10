import { Request, Response, NextFunction } from 'express';
import { Customer } from './customer.model';
import { ApiError } from '../../common/ApiError';
import { AuthRequest } from '../../middleware/authenticate';
import bcrypt from 'bcryptjs';
import { AuditService } from '../audit/audit.service';
import { ChitSubscription } from '../chit-subscriptions/chit-subscription.model';
import { generateUniqueChitId, resolveGroupTicketNumber } from '../chit-subscriptions/chit-subscription.controller';
import { FinancialService } from '../financials/financial.service';

export class CustomerController {
  static async createCustomer(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { name, mobile, address, password, aadhar, pan, email } = req.body;
      
      const phone = mobile || req.body.phone;
      const fullName = (name || req.body.fullName || '').toString().trim();
      
      if (!phone || !fullName) {
        throw new ApiError(400, 'Name and Mobile are required', 'VALIDATION_ERROR');
      }

      if (fullName.length < 3) {
        throw new ApiError(400, 'Customer name must be at least 3 characters', 'VALIDATION_ERROR');
      }

      const cleanPhone = phone.toString().replace(/\D/g, '');
      if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
        throw new ApiError(400, 'Mobile number must start with 6, 7, 8, or 9 and have exactly 10 digits', 'VALIDATION_ERROR');
      }

      // Optional Aadhaar Validation (strictly optional)
      let cleanAadhar = '';
      if (aadhar && aadhar.toString().trim()) {
        cleanAadhar = aadhar.toString().replace(/\D/g, '');
        if (cleanAadhar.length > 0 && cleanAadhar.length !== 12) {
          throw new ApiError(400, 'Aadhaar number must be exactly 12 numeric digits if provided', 'VALIDATION_ERROR');
        }
      }

      // Optional PAN Validation (strictly optional)
      let cleanPan = '';
      if (pan && pan.toString().trim()) {
        cleanPan = pan.toString().trim().toUpperCase();
        if (cleanPan.length > 0 && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(cleanPan)) {
          throw new ApiError(400, 'PAN number must be a valid 10-character code (e.g. ABCDE1234F) if provided', 'VALIDATION_ERROR');
        }
      }

      // Optional Email Validation
      let cleanEmail = '';
      if (email && email.toString().trim()) {
        cleanEmail = email.toString().trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
          throw new ApiError(400, 'Invalid email address format', 'VALIDATION_ERROR');
        }
      }

      const { idempotencyKey } = req.body;
      if (idempotencyKey) {
        const dupIdemp = await Customer.findOne({ idempotencyKey });
        if (dupIdemp) {
          res.status(200).json({ success: true, duplicatePrevented: true, message: 'Duplicate submission prevented; returning existing customer record.', data: dupIdemp });
          return;
        }
      }

      const existing = await Customer.findOne({ phone: cleanPhone });
      if (existing) {
        res.status(409).json({
          success: false,
          code: 'CUSTOMER_EXISTS',
          message: 'Already registered with this mobile number. Use the existing customer profile instead.',
          existingCustomer: {
            id: existing.customerCode || String(existing._id),
            mongoId: String(existing._id),
            customerCode: existing.customerCode,
            name: existing.fullName,
            fullName: existing.fullName,
            phone: existing.phone,
            mobile: existing.phone,
            address: existing.address,
            status: existing.status,
            scheme: existing.scheme,
            chits: existing.chits || [],
            activeChits: (existing.chits || []).length,
          },
        });
        return;
      }

      let passwordHash;
      if (password) {
        passwordHash = await bcrypt.hash(password, 10);
      }

      const customerCode = req.body.customerCode || `TC-${Math.floor(Math.random() * 90000) + 10000}`;

      const incomingChits = Array.isArray(req.body.chits)
        ? req.body.chits.map((ch: any) => {
            const cId = ch.chitId || ch.id || generateUniqueChitId(ch.groupId || ch.groupName || 'CHIT', ch.ticketNumber);
            return { ...ch, id: cId, chitId: cId, syncedToMongo: true };
          })
        : [];

      let customer;
      try {
        customer = await Customer.create({
          ...req.body,
          customerCode,
          fullName,
          phone: cleanPhone,
          address: address ? address.toString().trim() : 'Registered Subscriber',
          aadhar: cleanAadhar || undefined,
          pan: cleanPan || undefined,
          email: cleanEmail || undefined,
          passwordHash,
          idempotencyKey: idempotencyKey || undefined,
          status: req.body.status || 'PENDING_APPROVAL',
          kycStatus: req.body.status === 'ACTIVE' ? 'VERIFIED' : 'PENDING',
          chits: incomingChits,
          activeChits: incomingChits.length,
          referredBy: req.body.referredBy ? req.body.referredBy.toString().trim() : undefined,
          registeredBy: req.body.registeredBy ? req.body.registeredBy.toString().trim() : 'Self Registered',
          createdBy: req.user?.userId,
        });
      } catch (dupErr: any) {
        if (dupErr?.code === 11000) {
          const dup = await Customer.findOne({ $or: [{ phone: cleanPhone }, { customerCode }] });
          res.status(409).json({
            success: false,
            code: 'CUSTOMER_EXISTS',
            message: 'Customer already exists (database uniqueness protection).',
            existingCustomer: dup || undefined,
          });
          return;
        }
        throw dupErr;
      }

      // Sync ChitSubscription documents for any initial chits
      for (const ch of incomingChits) {
        if (ch.groupId && ch.groupId !== 'PENDING') {
          await ChitSubscription.findOneAndUpdate(
            { chitId: ch.chitId },
            {
              $set: {
                chitId: ch.chitId,
                customerId: customer._id,
                customerCode: customer.customerCode,
                customerName: customer.fullName,
                groupId: ch.groupId,
                groupName: ch.groupName || ch.groupId,
                scheme: ch.scheme || 'Regular',
                chitValue: Number(ch.chitValue || 100000),
                monthlyInstallment: Number(ch.monthlyInstallment || 5000),
                durationMonths: Number(ch.duration || ch.months || 20),
                ticketNumber: String(ch.ticketNumber || '1'),
                firstDueDate: ch.firstDueDate || ch.dueDate,
                startMonth: ch.startMonth,
                paymentStatus: ch.paymentStatus || 'DUE',
                status: 'ACTIVE',
                isDeleted: false,
              },
            },
            { upsert: true }
          ).catch(() => {});
        }
      }

      await AuditService.log({
        action: 'CUSTOMER_CREATE',
        entityType: 'Customer',
        entityId: customer.customerCode || String(customer._id),
        userId: req.user?.userId,
        userName: req.body.registeredBy || 'Admin',
        afterData: { customerCode: customer.customerCode, fullName: customer.fullName, phone: customer.phone, chitsCount: incomingChits.length },
      });

      res.status(201).json({ success: true, data: customer });
    } catch (error) {
      next(error);
    }
  }

  static async getCustomers(req: Request, res: Response, next: NextFunction) {
    try {
      const { branchId, assignedAgentId, search, status } = req.query;
      
      const filter: any = {};
      if (branchId) filter.branchId = branchId;
      if (assignedAgentId) filter.assignedAgentId = assignedAgentId;
      if (status) {
        if (status === 'PENDING_APPROVAL' || status === 'PENDING') {
          filter.$or = [{ status: 'PENDING_APPROVAL' }, { status: 'PENDING' }];
        } else {
          filter.status = status;
        }
      }
      
      if (search) {
        const searchStr = search.toString().trim();
        const orConditions: any[] = [
          { fullName: { $regex: searchStr, $options: 'i' } },
          { customerCode: { $regex: searchStr, $options: 'i' } },
          { phone: { $regex: searchStr, $options: 'i' } },
        ];
        if (/^[0-9a-fA-F]{24}$/.test(searchStr)) {
          orConditions.push({ _id: searchStr });
        }
        filter.$or = orConditions;
      }

      const customers = await Customer.find(filter)
        .populate('branchId', 'branchName branchCode')
        .populate('assignedAgentId', 'name phone')
        .sort({ createdAt: -1 });

      const deletedChitIds = await AuditService.getDeletedIds('CHIT_SUBSCRIPTION');

      const enriched = customers.map((doc: any) => {
        const c = doc.toObject();
        const chits = Array.isArray(c.chits)
          ? c.chits
              .filter((ch: any) => {
                const chId = String(ch.chitId || ch.id || '').trim().toLowerCase();
                if (chId && deletedChitIds.has(chId)) return false;
                if (/\(Ticket\s*#/i.test(String(ch.groupName || ch.groupId || ''))) return false;
                return true;
              })
              .map((ch: any) => ({ ...ch, syncedToMongo: true }))
          : [];
        c.chits = chits;
        c.activeChits = chits.length;
        let computedPending = 0;
        let computedPaid = 0;
        chits.forEach((ch: any) => {
          if (ch.totalPaid) computedPaid += Number(ch.totalPaid);
          if (ch.paidAmount) computedPaid += Number(ch.paidAmount);
          if (String(ch.paymentStatus || '').toUpperCase() === 'DUE') {
            computedPending += Number(ch.pending || ch.monthlyInstallment || ch.installmentAmount || 0);
          } else if (ch.pending) {
            computedPending += Number(ch.pending);
          }
        });
        if ((!c.totalPaid || c.totalPaid === 0) && computedPaid > 0) c.totalPaid = computedPaid;
        if ((!c.pending || c.pending === 0) && computedPending > 0) c.pending = computedPending;
        if (!c.scheme) {
          const ch0Scheme = chits[0]?.scheme;
          c.scheme = ch0Scheme || (c.interestedPlan?.includes('Fix') ? 'Fixed' : c.interestedPlan?.includes('Auc') ? 'Auction' : 'Regular');
        }
        if (!c.interestedPlan) {
          c.interestedPlan = chits[0]?.groupName || `${c.scheme} Scheme`;
        }
        return c;
      });

      res.status(200).json({ success: true, data: enriched });
    } catch (error) {
      next(error);
    }
  }

  static async getCustomerById(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const customerId = Array.isArray(id) ? id[0] : id;
      const isObjectId = typeof customerId === 'string' && /^[0-9a-fA-F]{24}$/.test(customerId);

      const orConditions: any[] = [];
      if (isObjectId) {
        orConditions.push({ _id: customerId });
      }
      if (customerId) {
        orConditions.push({ customerCode: customerId });
        orConditions.push({ phone: customerId });
      }

      const customer = await Customer.findOne(
        orConditions.length > 0 ? { $or: orConditions } : { customerCode: customerId }
      );

      if (!customer) {
        throw new ApiError(404, 'Customer not found', 'NOT_FOUND');
      }

      const cObj: any = customer.toObject();
      if (!cObj.scheme) {
        const ch0 = Array.isArray(cObj.chits) && cObj.chits.length > 0 ? cObj.chits[0] : null;
        cObj.scheme = ch0?.scheme || (cObj.interestedPlan?.includes('Fix') ? 'Fixed' : cObj.interestedPlan?.includes('Auc') ? 'Auction' : 'Regular');
      }
      if (!cObj.interestedPlan) {
        cObj.interestedPlan = cObj.chits?.[0]?.groupName || `${cObj.scheme} Scheme`;
      }

      res.status(200).json({ success: true, data: cObj });
    } catch (error) {
      next(error);
    }
  }

  static async updateCustomerStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { status, fullName, phone, address, name, mobile } = req.body;

      if (status && !['ACTIVE', 'INACTIVE', 'PENDING_APPROVAL', 'REJECTED'].includes(status)) {
        throw new ApiError(400, 'Invalid customer status', 'VALIDATION_ERROR');
      }

      const customerId = Array.isArray(id) ? id[0] : id;
      const isObjectId = typeof customerId === 'string' && /^[0-9a-fA-F]{24}$/.test(customerId);

      const orConditions: any[] = [];
      if (isObjectId) {
        orConditions.push({ _id: customerId });
      }
      if (customerId) {
        orConditions.push({ customerCode: customerId });
        orConditions.push({ phone: customerId });
      }

      const customer = await Customer.findOne(
        orConditions.length > 0 ? { $or: orConditions } : { customerCode: customerId }
      );

      if (!customer) {
        throw new ApiError(404, 'Customer not found', 'NOT_FOUND');
      }

      if (status) {
        customer.status = status as any;
        if (status === 'ACTIVE') {
          customer.kycStatus = 'VERIFIED';
        }
      }
      if (fullName || name) customer.fullName = fullName || name;
      if (phone || mobile) customer.phone = phone || mobile;
      if (address) customer.address = address;
      if (req.body.scheme) customer.scheme = req.body.scheme;
      if (req.body.interestedPlan) customer.interestedPlan = req.body.interestedPlan;
      if (Array.isArray(req.body.chits)) {
        const deletedChitIds = await AuditService.getDeletedIds('CHIT_SUBSCRIPTION');
        const deletedSubs = await ChitSubscription.find({ customerId: customer._id, isDeleted: true }, { chitId: 1 }).lean();
        deletedSubs.forEach((ds: any) => {
          if (ds.chitId) deletedChitIds.add(String(ds.chitId).trim().toLowerCase());
        });

        const sanitizedChits = req.body.chits
          .filter((ch: any) => {
            const chId = String(ch.chitId || ch.id || '').trim().toLowerCase();
            if (chId && deletedChitIds.has(chId)) return false;
            if (/\(Ticket\s*#/i.test(String(ch.groupName || ch.groupId || ''))) return false;
            return true;
          })
          .map((ch: any) => ({ ...ch, syncedToMongo: true }));
        customer.chits = sanitizedChits;
        customer.activeChits = sanitizedChits.length;
        customer.markModified('chits');
      }
      if (req.body.pending !== undefined) customer.pending = req.body.pending;
      if (req.body.totalPaid !== undefined) customer.totalPaid = req.body.totalPaid;
      if (req.body.fcmToken !== undefined) customer.fcmToken = req.body.fcmToken;
      if (req.body.referredBy !== undefined) customer.referredBy = req.body.referredBy;
      if (req.body.registeredBy !== undefined) customer.registeredBy = req.body.registeredBy;
      if (req.body.password) {
        customer.passwordHash = await bcrypt.hash(req.body.password, 10);
      }

      await customer.save();

      if (Array.isArray(req.body.chits)) {
        for (const ch of customer.chits || []) {
          const cid = String(ch.chitId || ch.id || '').trim();
          if (!cid || ch.groupId === 'PENDING') continue;
          const existingSub = await ChitSubscription.findOne({ chitId: cid, isDeleted: { $ne: true } });
          if (existingSub) {
            if (ch.isWithdrawn !== undefined) existingSub.isWithdrawn = Boolean(ch.isWithdrawn);
            if (ch.disbursedMonth || ch.withdrawnMonth) {
              existingSub.disbursedMonth = Number(ch.disbursedMonth || ch.withdrawnMonth);
            }
            if (ch.withdrawnAmount !== undefined) existingSub.withdrawnAmount = Number(ch.withdrawnAmount || 0);
            if (ch.withdrawnAt) {
              const dt = new Date(ch.withdrawnAt);
              if (!isNaN(dt.getTime())) existingSub.withdrawnAt = dt;
            }
            if (ch.foremanCommissionPct !== undefined) existingSub.foremanCommissionPct = Number(ch.foremanCommissionPct);
            if (ch.postDrawInterestPct !== undefined) existingSub.postDrawInterestPct = Number(ch.postDrawInterestPct);
            await existingSub.save().catch(() => {});
            await FinancialService.syncAndComputeChit(existingSub).catch(() => {});
          }
        }
      }

      res.status(200).json({ success: true, message: `Customer updated successfully`, data: customer });
    } catch (error) {
      next(error);
    }
  }

  static async registerFcmToken(req: Request, res: Response, next: NextFunction) {
    try {
      const { userId, phone, fcmToken, expoPushToken } = req.body;
      const effectiveToken = String(fcmToken || expoPushToken || '').trim();
      if (!effectiveToken) {
        res.status(400).json({ success: false, message: 'fcmToken is required' });
        return;
      }
      const isObjectId = typeof userId === 'string' && /^[0-9a-fA-F]{24}$/.test(userId);
      const orConditions: any[] = [];
      if (isObjectId) orConditions.push({ _id: userId });
      if (userId) {
        orConditions.push({ customerCode: userId });
        orConditions.push({ phone: userId });
      }
      const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);
      if (cleanPhone.length === 10) {
        orConditions.push({ phone: cleanPhone });
        orConditions.push({ phone: { $regex: `${cleanPhone}$` } });
      } else if (phone) {
        orConditions.push({ phone });
      }

      if (orConditions.length > 0) {
        await Customer.updateMany({ $or: orConditions }, { $set: { fcmToken: effectiveToken } });
      }
      res.status(200).json({ success: true, message: 'FCM token registered successfully' });
    } catch (error) {
      next(error);
    }
  }

  static async customerLogin(req: Request, res: Response, next: NextFunction) {
    try {
      const { identifier, password } = req.body;
      const phone = identifier;

      const customer = await Customer.findOne({
        $or: [{ phone }, { customerCode: identifier }]
      });

      if (!customer) {
        throw new ApiError(401, 'Customer not found with these credentials', 'UNAUTHORIZED');
      }

      if (customer.status !== 'ACTIVE') {
        if (customer.status === 'REJECTED') {
          throw new ApiError(403, 'Your account registration was rejected by administrator. Please contact support.', 'ACCOUNT_REJECTED');
        }
        if (customer.status === 'INACTIVE') {
          throw new ApiError(403, 'Your account has been deactivated by administrator. Please contact your branch.', 'ACCOUNT_DEACTIVATED');
        }
        throw new ApiError(403, 'Your account registration is awaiting Admin Approval. You can access your account once approved by the administrator.', 'ACCOUNT_PENDING');
      }

      if (customer.passwordHash) {
        const isMatch = await bcrypt.compare(password, customer.passwordHash);
        if (!isMatch) {
          throw new ApiError(401, 'Invalid password', 'UNAUTHORIZED');
        }
      }

      res.status(200).json({
        success: true,
        message: 'Login successful',
        data: {
          token: `customer-token-${customer.customerCode}`,
          user: {
            id: customer.customerCode,
            mongoId: customer._id,
            name: customer.fullName,
            phone: customer.phone,
            role: 'CUSTOMER',
            address: customer.address,
            status: customer.status,
            permissions: ['customer.read']
          }
        }
      });
    } catch (error) {
      next(error);
    }
  }

  static async trackChit(req: Request, res: Response, next: NextFunction) {
    try {
      const customerId = (req.query?.customerId || req.body?.customerId || '').toString().trim();
      const mobile = (req.query?.mobile || req.query?.phone || req.body?.mobile || req.body?.phone || '').toString().trim();

      if (!customerId && !mobile) {
        throw new ApiError(400, 'Please provide Customer ID or Registered Mobile Number', 'VALIDATION_ERROR');
      }

      const cleanPhone = mobile.replace(/\D/g, '');

      // Build search query
      const orConditions: any[] = [];
      if (customerId) {
        orConditions.push({ customerCode: { $regex: new RegExp(`^${customerId}$`, 'i') } });
        if (/^[0-9a-fA-F]{24}$/.test(customerId)) {
          orConditions.push({ _id: customerId });
        }
      }
      if (cleanPhone) {
        orConditions.push({ phone: { $regex: cleanPhone } });
      }

      const customer = await Customer.findOne({ $or: orConditions });

      if (!customer) {
        throw new ApiError(404, 'No active chit subscription found. Please check your Customer ID or Mobile Number.', 'NOT_FOUND');
      }

      const chits = Array.isArray(customer.chits) && customer.chits.length > 0
        ? customer.chits.map((c: any, index: number) => {
            const installment = Number(c.monthlyInstallment || 2500);
            const totalPaid = Number(customer.totalPaid || installment);
            const duration = Number(c.duration || c.months || 20);
            const paidMonths = Math.max(1, Math.min(duration, Math.floor(totalPaid / installment)));
            return {
              id: c.groupId || `CHIT-GRP-${index + 1}`,
              groupName: c.groupName || c.groupId || 'Premier Chit Plan',
              chitValue: Number(c.chitValue || 50000),
              monthlyInstallment: installment,
              duration,
              ticketNumber: c.ticketNumber || `#0${index + 1}`,
              scheme: c.scheme || 'Auction Chit',
              joinedDate: c.joinedDate || customer.createdAt,
              dueDate: c.dueDate || new Date(Date.now() + 10 * 86400000).toISOString().split('T')[0],
              paymentStatus: c.paymentStatus || (customer.pending ? 'DUE' : 'PAID'),
              installmentsPaid: paidMonths,
              progressPercent: Math.round((paidMonths / duration) * 100),
            };
          })
        : [
            {
              id: 'CHIT-PREM-101',
              groupName: 'Jenista Premium Savings',
              chitValue: 100000,
              monthlyInstallment: 5000,
              duration: 20,
              ticketNumber: '#01',
              scheme: 'Regular Monthly',
              joinedDate: customer.createdAt,
              dueDate: new Date(Date.now() + 10 * 86400000).toISOString().split('T')[0],
              paymentStatus: 'UP_TO_DATE',
              installmentsPaid: 1,
              progressPercent: 5,
            }
          ];

      // Mask phone for privacy in public tracker: e.g. "******7411"
      const rawPhone = customer.phone || cleanPhone || '';
      const maskedPhone = rawPhone.length >= 4 
        ? `${'*'.repeat(Math.max(0, rawPhone.length - 4))}${rawPhone.slice(-4)}`
        : rawPhone;

      res.status(200).json({
        success: true,
        data: {
          customerCode: customer.customerCode,
          fullName: customer.fullName,
          phone: maskedPhone,
          status: customer.status,
          kycStatus: customer.kycStatus || 'VERIFIED',
          totalPaid: customer.totalPaid || 0,
          pending: customer.pending || 0,
          chits,
        }
      });
    } catch (error) {
      next(error);
    }
  }

  static async deleteCustomer(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const customerId = (Array.isArray(id) ? id[0] : id || '').toString().trim();
      const queryPhone = (req.query?.phone || req.query?.mobile || req.body?.phone || req.body?.mobile || '').toString().trim();
      const queryName = (req.query?.name || req.body?.name || '').toString().trim();
      const isObjectId = /^[0-9a-fA-F]{24}$/.test(customerId);

      const orConditions: any[] = [];
      if (isObjectId) {
        orConditions.push({ _id: customerId });
      }
      if (customerId) {
        orConditions.push({ customerCode: customerId });
        orConditions.push({ phone: customerId });
      }
      if (queryPhone) {
        const cleanP = queryPhone.replace(/\D/g, '');
        orConditions.push({ phone: cleanP });
        orConditions.push({ phone: queryPhone });
      }
      if (queryName) {
        orConditions.push({ fullName: queryName });
      }

      // 1. Find all matching customers in database
      const targetCustomers = await Customer.find(
        orConditions.length > 0 ? { $or: orConditions } : { customerCode: customerId }
      );

      // Collect all identifiers
      const idSet = new Set<string>();
      const mongoIds: any[] = [];
      const phoneSet = new Set<string>();
      const nameSet = new Set<string>();

      if (customerId) idSet.add(customerId);
      if (isObjectId) mongoIds.push(customerId);
      if (queryPhone) {
        phoneSet.add(queryPhone);
        const cleanQP = queryPhone.replace(/\D/g, '');
        if (cleanQP) phoneSet.add(cleanQP);
      }
      if (queryName) nameSet.add(queryName);

      targetCustomers.forEach(c => {
        if (c._id) {
          mongoIds.push(c._id);
          idSet.add(c._id.toString());
        }
        if (c.customerCode) idSet.add(c.customerCode);
        if (c.phone) {
          phoneSet.add(c.phone);
          const cleanCP = c.phone.replace(/\D/g, '');
          if (cleanCP) phoneSet.add(cleanCP);
        }
        if (c.fullName) nameSet.add(c.fullName);
      });

      const allIds = Array.from(idSet).filter(Boolean);
      const allPhones = Array.from(phoneSet).filter(Boolean);
      const allNames = Array.from(nameSet).filter(Boolean);

      // 2. Delete Customer document(s)
      if (orConditions.length > 0) {
        await Customer.deleteMany({ $or: orConditions });
      }

      // 3. Cascade Delete: Payment Requests (verification submissions)
      try {
        const { PaymentRequestModel } = await import('../payments/payment-request.model');
        const pReqConditions: any[] = [];
        if (allIds.length > 0) pReqConditions.push({ customerId: { $in: allIds } });
        if (allPhones.length > 0) pReqConditions.push({ mobile: { $in: allPhones } });
        if (allNames.length > 0) pReqConditions.push({ customerName: { $in: allNames } });
        if (pReqConditions.length > 0) {
          await PaymentRequestModel.deleteMany({ $or: pReqConditions });
        }
      } catch (err) {
        console.warn('Error cascade deleting payment requests:', err);
      }

      // 4. Cascade Delete: Withdrawal Requests (claims / disbursals)
      try {
        const { WithdrawalRequestModel } = await import('../payments/withdrawal-request.model');
        const wReqConditions: any[] = [];
        if (allIds.length > 0) wReqConditions.push({ customerId: { $in: allIds } });
        if (allPhones.length > 0) wReqConditions.push({ mobile: { $in: allPhones } });
        if (allNames.length > 0) wReqConditions.push({ customerName: { $in: allNames } });
        if (wReqConditions.length > 0) {
          await WithdrawalRequestModel.deleteMany({ $or: wReqConditions });
        }
      } catch (err) {
        console.warn('Error cascade deleting withdrawal requests:', err);
      }

      // 5. Cascade Delete: Receipts & ChitSubscriptions
      try {
        const { Receipt } = await import('../receipts/receipt.model');
        const receiptConditions: any[] = [];
        if (allIds.length > 0) receiptConditions.push({ customerId: { $in: allIds } });
        if (allPhones.length > 0) receiptConditions.push({ customerId: { $in: allPhones } });
        if (allNames.length > 0) receiptConditions.push({ customerName: { $in: allNames } });
        if (receiptConditions.length > 0) {
          const matchedReceipts = await Receipt.find({ $or: receiptConditions }).select('receiptNumber').lean();
          for (const mr of matchedReceipts) {
            if (mr.receiptNumber) await AuditService.markDeleted('PAYMENT', String(mr.receiptNumber), 'Admin');
          }
          await Receipt.deleteMany({ $or: receiptConditions });
        }
      } catch (err) {
        console.warn('Error cascade deleting receipts:', err);
      }

      try {
        const subQuery: any[] = [];
        if (mongoIds.length > 0) subQuery.push({ customerId: { $in: mongoIds } });
        if (allIds.length > 0) subQuery.push({ customerCode: { $in: allIds } });
        if (allPhones.length > 0) subQuery.push({ customerCode: { $in: allPhones } });
        if (subQuery.length > 0) {
          const subsToDel = await ChitSubscription.find({ $or: subQuery }).select('chitId').lean();
          await ChitSubscription.updateMany(
            { $or: subQuery },
            { $set: { isDeleted: true, status: 'DELETED', deletedAt: new Date(), deletedBy: 'Admin' } }
          );
          for (const sd of subsToDel) {
            if (sd.chitId) await AuditService.markDeleted('CHIT_SUBSCRIPTION', sd.chitId, 'Admin');
          }
        }
      } catch (err) {
        console.warn('Error soft-deleting chit subscriptions:', err);
      }

      // 6. Cascade Delete: Payments & Payouts
      try {
        const { Payment } = await import('../payments/payment.model');
        const { Payout } = await import('../payouts/payout.model');
        if (mongoIds.length > 0) {
          await Payment.deleteMany({ customerId: { $in: mongoIds } });
          await Payout.deleteMany({ customerId: { $in: mongoIds } });
        }
      } catch (err) {
        console.warn('Error cascade deleting payments/payouts:', err);
      }

      // 7. Cascade Delete: Chit Members, Installments & Bids
      try {
        const { ChitMember } = await import('../chit-members/chit-member.model');
        const { AuctionBid } = await import('../auction-bids/auction-bid.model');
        if (mongoIds.length > 0) {
          const members = await ChitMember.find({ customerId: { $in: mongoIds } });
          const memberIds = members.map(m => m._id);
          await ChitMember.deleteMany({ customerId: { $in: mongoIds } });
          if (memberIds.length > 0) {
            await AuctionBid.deleteMany({ memberId: { $in: memberIds } });
          }
        }
      } catch (err) {
        console.warn('Error cascade deleting chit memberships:', err);
      }

      // 8. Cascade Delete: Notifications
      try {
        const { Notification } = await import('../notifications/notification.model');
        const notifConditions: any[] = [];
        if (allIds.length > 0) notifConditions.push({ 'metadata.customerId': { $in: allIds } });
        if (mongoIds.length > 0) notifConditions.push({ userId: { $in: mongoIds } });
        if (notifConditions.length > 0) {
          await Notification.deleteMany({ $or: notifConditions });
        }
      } catch (err) {
        console.warn('Error cascade deleting notifications:', err);
      }

      await AuditService.log({
        action: 'CUSTOMER_DELETE',
        entityType: 'Customer',
        entityId: customerId,
        beforeData: targetCustomers,
        metadata: { allIds, allPhones, allNames },
      });
      for (const dId of allIds) {
        await AuditService.markDeleted('CUSTOMER', dId, 'Admin');
      }

      res.status(200).json({ 
        success: true, 
        message: 'Customer and all associated records (payments, receipts, withdrawals, memberships) permanently deleted successfully' 
      });
    } catch (error) {
      next(error);
    }
  }

  static async addChitToCustomer(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const chit = req.body;
      const customerId = Array.isArray(id) ? id[0] : id;
      const isObjectId = typeof customerId === 'string' && /^[0-9a-fA-F]{24}$/.test(customerId);

      const orConditions: any[] = [];
      if (isObjectId) {
        orConditions.push({ _id: customerId });
      }
      if (customerId) {
        orConditions.push({ customerCode: customerId });
        orConditions.push({ phone: customerId });
      }

      const customer = await Customer.findOne(
        orConditions.length > 0 ? { $or: orConditions } : { customerCode: customerId }
      );

      if (!customer) {
        throw new ApiError(404, 'Customer not found', 'NOT_FOUND');
      }

      if (chit.scheme) {
        customer.scheme = chit.scheme;
      }
      if (chit.groupName) {
        customer.interestedPlan = chit.groupName;
      }

      const existingChits = Array.isArray(customer.chits) ? customer.chits : [];
      const normTicket = (t: any) => String(t || '').replace(/[^0-9]/g, '').replace(/^0+/, '') || String(t || '').trim().toLowerCase();
      const incomingTicket = normTicket(chit.ticketNumber);
      const incomingGroup = String(chit.groupId || chit.groupName || '').trim().toLowerCase();
      const incomingScheme = String(chit.scheme || '').trim().toLowerCase();
      const assignedChitId = String(chit.chitId || chit.id || generateUniqueChitId(chit.groupId || chit.groupName || 'CHIT', chit.ticketNumber || '1')).trim();
      const incomingChitWithSync = { ...chit, id: assignedChitId, chitId: assignedChitId, syncedToMongo: true };

      // Match only exact same chit ID or exact same group + ticket + scheme
      let foundIndex = existingChits.findIndex((c: any) => {
        if ((chit.chitId && c.chitId && String(c.chitId) === String(chit.chitId)) || (chit.id && c.id && String(c.id) === String(chit.id))) return true;
        if (c.groupId === 'PENDING' && existingChits.length === 1) return true;
        const cGroup = String(c.groupId || c.groupName || '').trim().toLowerCase();
        const cTicket = normTicket(c.ticketNumber);
        const cScheme = String(c.scheme || '').trim().toLowerCase();
        const sameGrp = incomingGroup && (cGroup === incomingGroup || (chit.groupName && String(c.groupName || '').trim().toLowerCase() === String(chit.groupName).trim().toLowerCase()));
        const sameTick = incomingTicket && cTicket && incomingTicket === cTicket;
        const sameSch = !incomingScheme || !cScheme || incomingScheme === cScheme;
        return Boolean(sameGrp && sameTick && sameSch);
      });

      if (foundIndex >= 0 && foundIndex < existingChits.length) {
        const preservedId = existingChits[foundIndex].chitId || existingChits[foundIndex].id || assignedChitId;
        existingChits[foundIndex] = { ...existingChits[foundIndex], ...incomingChitWithSync, id: preservedId, chitId: preservedId };
        customer.chits = existingChits;
      } else {
        const safeTicket = await resolveGroupTicketNumber({
          groupId: chit.groupId,
          groupName: chit.groupName,
          requestedTicket: chit.ticketNumber,
          excludeChitId: assignedChitId,
        });
        const newChitEntry = {
          ...incomingChitWithSync,
          ticketNumber: safeTicket,
        };
        // Keep all existing chits and add the new plan/ticket for this customer
        customer.chits = [...existingChits, newChitEntry];
      }

      if (chit.monthlyInstallment && (!existingChits.length || foundIndex === -1)) {
        customer.pending = (Number(customer.pending) || 0) + Number(chit.monthlyInstallment);
      }
      customer.activeChits = (customer.chits || []).length;
      customer.markModified('chits');
      await customer.save();

      // Mirror in independent ChitSubscription collection
      const activeChitObj = foundIndex >= 0 ? customer.chits[foundIndex] : customer.chits[customer.chits.length - 1];
      const syncedSub = await ChitSubscription.findOneAndUpdate(
        { chitId: activeChitObj.chitId || assignedChitId },
        {
          $set: {
            chitId: activeChitObj.chitId || assignedChitId,
            customerId: customer._id,
            customerCode: customer.customerCode,
            customerName: customer.fullName,
            groupId: activeChitObj.groupId || activeChitObj.groupName || 'GROUP',
            groupName: activeChitObj.groupName || activeChitObj.groupId || 'Group',
            scheme: activeChitObj.scheme || 'Regular',
            chitValue: Number(activeChitObj.chitValue || 100000),
            monthlyInstallment: Number(activeChitObj.monthlyInstallment || 5000),
            durationMonths: Number(activeChitObj.duration || activeChitObj.months || 20),
            ticketNumber: String(activeChitObj.ticketNumber || '1'),
            firstDueDate: activeChitObj.firstDueDate || activeChitObj.dueDate,
            startMonth: activeChitObj.startMonth,
            foremanCommissionPct: Number(activeChitObj.foremanCommissionPct ?? 5),
            postDrawInterestPct: Number(activeChitObj.postDrawInterestPct ?? 1),
            isWithdrawn: Boolean(activeChitObj.isWithdrawn),
            disbursedMonth: activeChitObj.disbursedMonth || activeChitObj.withdrawnMonth || undefined,
            withdrawnAmount: Number(activeChitObj.withdrawnAmount || 0),
            withdrawnAt: activeChitObj.withdrawnAt ? new Date(activeChitObj.withdrawnAt) : undefined,
            paymentStatus: activeChitObj.paymentStatus || 'DUE',
            status: 'ACTIVE',
            isDeleted: false,
          },
        },
        { upsert: true, new: true }
      ).catch(() => null);

      if (syncedSub) {
        await FinancialService.syncAndComputeChit(syncedSub).catch(() => {});
      }

      await AuditService.log({
        action: 'CHIT_SUBSCRIPTION_CREATE',
        entityType: 'ChitSubscription',
        entityId: activeChitObj.chitId || assignedChitId,
        afterData: activeChitObj,
        metadata: { customerCode: customer.customerCode, customerName: customer.fullName },
      });

      res.status(200).json({ success: true, message: 'Chit added to customer successfully', data: customer });
    } catch (error) {
      next(error);
    }
  }

  static async removeChitFromCustomer(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const body = req.body || {};
      const groupId = req.query.groupId || body.groupId;
      const ticketNumber = req.query.ticketNumber || body.ticketNumber;
      const scheme = req.query.scheme || body.scheme;
      const chitId = req.query.chitId || body.chitId;

      const cleanTicketNumber = ticketNumber ? String(ticketNumber).replace(/[^0-9]/g, '').replace(/^0+/, '').trim() : '';
      const cleanGroupId = groupId ? String(groupId).trim().toLowerCase() : '';
      const cleanScheme = scheme ? String(scheme).trim().toLowerCase() : '';
      const rawChitId = chitId ? String(chitId).trim() : '';
      const isPhoneOrPlaceholder = !rawChitId || rawChitId.startsWith('MEM-') || /^\+?\d{10,13}$/.test(rawChitId);
      const cleanChitId = isPhoneOrPlaceholder ? '' : rawChitId;

      // Safety guard: NEVER allow deletion without a specific real chitId OR (groupId + ticketNumber)
      if (!cleanChitId && (!cleanGroupId || !cleanTicketNumber)) {
        return res.status(400).json({
          success: false,
          message: 'A specific chitId (or both groupId and ticketNumber) is required for independent chit deletion. Cannot delete using customerId alone.',
        });
      }

      const customerId = Array.isArray(id) ? id[0] : id;
      const isObjectId = typeof customerId === 'string' && /^[0-9a-fA-F]{24}$/.test(customerId);

      const orConditions: any[] = [];
      if (isObjectId) orConditions.push({ _id: customerId });
      if (customerId) {
        orConditions.push({ customerCode: customerId });
        orConditions.push({ phone: customerId });
      }

      const customer = await Customer.findOne(
        orConditions.length > 0 ? { $or: orConditions } : { customerCode: customerId }
      );

      if (!customer) {
        return res.status(404).json({ success: false, message: 'Customer not found' });
      }

      const existingChits = Array.isArray(customer.chits) ? customer.chits : [];
      const removedChits: any[] = [];
      const usableChitId = (cleanChitId && cleanChitId !== customer.customerCode && cleanChitId !== customer.phone && cleanChitId !== String(customer._id))
        ? cleanChitId
        : '';

      const matchesGroupTicketScheme = (c: any) => {
        if (!cleanGroupId || !cleanTicketNumber) return false;
        const cGroupId = String(c.groupId || c.groupName || '').trim().toLowerCase();
        const cGroupName = String(c.groupName || '').trim().toLowerCase();
        const cTicket = String(c.ticketNumber || '').replace(/[^0-9]/g, '').replace(/^0+/, '').trim();
        const cScheme = String(c.scheme || '').trim().toLowerCase();

        const matchGroup = cGroupId === cleanGroupId || cGroupName === cleanGroupId;
        const matchTicket = cTicket === cleanTicketNumber;
        const matchScheme = !cleanScheme || !cScheme || cScheme === cleanScheme;
        return matchGroup && matchTicket && matchScheme;
      };

      // Try exact real chitId match first; if zero chits had that exact ID (legacy records lacking stored chitId), remove ONLY 1 matching (group+ticket+scheme)
      const hasExactIdMatch = usableChitId
        ? existingChits.some((c: any) => c.chitId === usableChitId || c.id === usableChitId || String(c._id || '') === usableChitId)
        : false;

      let removedOneFallback = false;
      const updatedChits = existingChits.filter((c: any) => {
        if (hasExactIdMatch) {
          if (c.chitId === usableChitId || c.id === usableChitId || String(c._id || '') === usableChitId) {
            removedChits.push(c);
            return false;
          }
          return true;
        }

        if (!removedOneFallback && matchesGroupTicketScheme(c)) {
          removedOneFallback = true;
          removedChits.push(c);
          return false;
        }
        return true;
      });

      customer.chits = updatedChits;
      customer.activeChits = updatedChits.length;

      // Also cancel/remove linked receipts and deduct this chit's paid total from customer.totalPaid
      const deletedChitIds = removedChits.map((rc) => rc.chitId || rc.id).filter(Boolean);
      if (usableChitId && !deletedChitIds.includes(usableChitId)) deletedChitIds.push(usableChitId);

      let cancelledReceiptSum = 0;
      try {
        const { Receipt } = await import('../receipts/receipt.model');
        const receiptOr: any[] = [];
        if (deletedChitIds.length > 0) {
          receiptOr.push({ chitId: { $in: deletedChitIds } });
        }
        if (cleanGroupId && cleanTicketNumber) {
          const custRefs = [customer.customerCode, customer.phone, String(customer._id)].filter(Boolean);
          const groupRegex = new RegExp(`^${cleanGroupId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
          const tickVariants = [cleanTicketNumber, `#${cleanTicketNumber}`, `#0${cleanTicketNumber}`, `##${cleanTicketNumber}`];
          receiptOr.push({
            customerId: { $in: custRefs },
            $or: [{ chitGroupId: groupRegex }, { groupName: groupRegex }],
            ticketNumber: { $in: tickVariants },
          });
        }
        if (receiptOr.length > 0) {
          const matchingReceipts = await Receipt.find({ status: { $ne: 'CANCELLED' }, $or: receiptOr });
          for (const rec of matchingReceipts) {
            cancelledReceiptSum += Number(rec.amount || 0);
            rec.status = 'CANCELLED';
            await rec.save();
            if (rec.receiptNumber) {
              await AuditService.markDeleted('PAYMENT', rec.receiptNumber, 'Admin');
            }
          }
        }
      } catch (recErr) {
        console.warn('Error cancelling linked receipts on chit delete:', recErr);
      }

      const removedChitPaid = removedChits.reduce((sum, rc) => sum + Number(rc.totalPaid || 0), 0);
      const totalToDeduct = Math.max(removedChitPaid, cancelledReceiptSum);
      if (totalToDeduct > 0) {
        customer.totalPaid = Math.max(0, Number(customer.totalPaid || 0) - totalToDeduct);
      }

      customer.markModified('chits');
      await customer.save();

      // Soft-delete matching ChitSubscription(s) while preserving audit history
      if (deletedChitIds.length > 0) {
        const { Installment } = await import('../installments/installment.model');
        await ChitSubscription.updateMany(
          { chitId: { $in: deletedChitIds } },
          { $set: { isDeleted: true, status: 'DELETED', deletedAt: new Date(), deletedBy: 'Admin' } }
        ).catch(() => {});
        await Installment.deleteMany({ chitId: { $in: deletedChitIds } }).catch(() => {});
        for (const dId of deletedChitIds) {
          await AuditService.markDeleted('CHIT_SUBSCRIPTION', dId, 'Admin');
        }
      }

      await AuditService.log({
        action: 'CHIT_SUBSCRIPTION_DELETE',
        entityType: 'ChitSubscription',
        entityId: deletedChitIds[0] || `${cleanGroupId}#${cleanTicketNumber}`,
        beforeData: removedChits,
        metadata: { customerCode: customer.customerCode, customerName: customer.fullName, remainingChitsCount: updatedChits.length },
      });

      // Also clean from ChitMember collection if present
      try {
        const { ChitMember } = await import('../chit-members/chit-member.model');
        const memberConditions: any[] = [{ customerId: customer._id }];
        if (cleanTicketNumber && !isNaN(Number(cleanTicketNumber))) {
          memberConditions.push({ ticketNumber: Number(cleanTicketNumber) });
        }
        if (memberConditions.length > 1) {
          await ChitMember.deleteMany({ $and: memberConditions });
        }
      } catch (err) {
        console.warn('Error deleting chit member record:', err);
      }

      res.status(200).json({ success: true, message: 'Chit removed independently; other chits and customer master preserved.', data: customer });
    } catch (error) {
      next(error);
    }
  }
}
