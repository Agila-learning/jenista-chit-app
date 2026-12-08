import { Request, Response, NextFunction } from 'express';
import {
  computeChitFinancials,
  extractMonthNumberFromReceipt,
} from '../chit-math';
import { FinancialService } from '../financial.service';
import { FinancialController } from '../financial.controller';

const makeMockRes = () => {
  const res: any = {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  };
  return res as Response & { statusCode: number; body: any };
};

describe('Jenista Chits Financial Calculation, Schedule & Overdue Audit (14 Acceptance Scenarios)', () => {
  const baseCustomer = {
    _id: '65f000000000000000000001',
    customerCode: 'CUST-101',
    fullName: 'Lakshmi Narayanan',
    phone: '9876543210',
    status: 'ACTIVE',
  };

  const makeFixedChit = (overrides: Record<string, any> = {}) => ({
    chitId: 'CHIT-FIXED-001',
    groupId: 'GRP-FIX-01',
    groupName: 'Jenista Fixed 1L',
    ticketNumber: '1',
    scheme: 'Fixed',
    chitValue: 100000,
    durationMonths: 20,
    foremanCommissionPct: 5,
    postDrawInterestPct: 1,
    monthlyInstallment: 5000,
    useConfiguredInstallment: true,
    firstDueDate: '2026-01-05',
    dueDayOfMonth: 5,
    isWithdrawn: false,
    ...overrides,
  });

  test('Scenario 1: Customer pays all 20 installments cleanly with zero balance and zero overdue', () => {
    const chit = makeFixedChit();
    const receipts = Array.from({ length: 20 }, (_, i) => ({
      receiptNumber: `REC-S1-${i + 1}`,
      chitId: chit.chitId,
      monthNum: i + 1,
      amount: 5000,
      receiptDate: new Date(2026, i, 4),
      paymentMethod: 'UPI',
      status: 'ACTIVE',
    }));

    const res = computeChitFinancials({
      customer: baseCustomer,
      chit,
      receipts,
      asOfDate: new Date(2027, 8, 10),
    });

    expect(res.kpis.netPrizeOnDisbursal).toBe(95000);
    expect(res.kpis.baseMonthlyDue).toBe(5000);
    expect(res.kpis.postDrawMonthlyDue).toBe(6000);
    expect(res.kpis.totalPayableWithInterest).toBe(100000);
    expect(res.kpis.totalAmountPaid).toBe(100000);
    expect(res.kpis.remainingBalance).toBe(0);
    expect(res.kpis.totalOverdueAmount).toBe(0);
    expect(res.kpis.paidInstallmentsCount).toBe(20);
    expect(res.kpis.pendingInstallmentsCount).toBe(0);
    expect(res.kpis.overdueInstallmentsCount).toBe(0);
    expect(res.schedule).toHaveLength(20);
    expect(res.schedule.every((r) => r.status === 'PAID' && r.outstandingDue === 0)).toBe(true);
  });

  test('Scenario 2 & 3: Mid-chit prize withdrawal adds +1% fee ONLY from Month D+1 onward without double charge, and recalculates if disbursal month or rate changes', () => {
    const initialReceipts = Array.from({ length: 10 }, (_, i) => ({
      receiptNumber: `REC-M${i + 1}`,
      chitId: 'CHIT-FIXED-001',
      monthNum: i + 1,
      amount: 5000,
      receiptDate: new Date(2026, i, 5),
      paymentMethod: 'BANK_TRANSFER',
      status: 'ACTIVE',
    }));

    // Customer withdraws prize in Month 10 (net prize 95,000). Months 1..10 remain 5,000; Months 11..20 become 6,000.
    const withdrawnAtM10 = computeChitFinancials({
      customer: baseCustomer,
      chit: makeFixedChit({
        isWithdrawn: true,
        disbursedMonth: 10,
        withdrawnAmount: 95000,
      }),
      receipts: initialReceipts,
      asOfDate: new Date(2026, 9, 6), // Oct 6, 2026 -> M1..M10 settled
    });

    expect(withdrawnAtM10.kpis.netPrizeOnDisbursal).toBe(95000);
    expect(withdrawnAtM10.kpis.postDrawMonthlyDue).toBe(6000);
    for (let m = 1; m <= 10; m++) {
      const row = withdrawnAtM10.schedule[m - 1];
      expect(row.interestCharge).toBe(0);
      expect(row.revisedDue).toBe(5000);
      expect(row.status).toBe('PAID');
    }
    for (let m = 11; m <= 20; m++) {
      const row = withdrawnAtM10.schedule[m - 1];
      expect(row.interestCharge).toBe(1000); // Exactly +1% of 100,000, never double charged
      expect(row.revisedDue).toBe(6000);
      expect(row.isPostDisbursalMonth).toBe(true);
    }
    // 10 * 5000 + 10 * 6000 = 110,000
    expect(withdrawnAtM10.kpis.totalPayableWithInterest).toBe(110000);
    expect(withdrawnAtM10.kpis.totalAmountPaid).toBe(50000);
    expect(withdrawnAtM10.kpis.remainingBalance).toBe(60000);

    // Scenario 3: Change withdrawal month to Month 12 & change configured interest rate to 1.5% on custom agreement (200,000 chit, 4% foreman commission)
    const customUpdated = computeChitFinancials({
      customer: baseCustomer,
      chit: makeFixedChit({
        chitValue: 200000,
        foremanCommissionPct: 4,
        postDrawInterestPct: 1.5,
        monthlyInstallment: 10000,
        isWithdrawn: true,
        disbursedMonth: 12,
      }),
      receipts: initialReceipts,
      asOfDate: new Date(2026, 9, 6),
    });

    expect(customUpdated.kpis.netPrizeOnDisbursal).toBe(192000); // 200k - 4% (8k)
    expect(customUpdated.kpis.postDrawInterestAmount).toBe(3000); // 1.5% of 200k
    expect(customUpdated.kpis.postDrawMonthlyDue).toBe(13000);
    expect(customUpdated.schedule[11].interestCharge).toBe(0); // Month 12 (disbursal month) has no extra fee
    expect(customUpdated.schedule[12].revisedDue).toBe(13000); // Month 13 onward carries +3,000 fee
    expect(customUpdated.kpis.totalPayableWithInterest).toBe(12 * 10000 + 8 * 13000);
  });

  test('Scenario 4, 5 & 6: Customer misses Oct, Nov, Dec (including partial Nov payment); overdue KPI equals ₹15,000 across 3 separate overdue items; paid installments excluded', () => {
    // Chit starts Oct 2026 (M1 = Oct 2026, M2 = Nov 2026, M3 = Dec 2026), prized withdrawn at Month 1 boundary so M1=5,000, M2=6,000, M3=6,000
    // Also test Regular / Fixed where M1 is paid before vs unpaid. Let's model M1..M12 where M1..M9 are paid, withdrawn in M9,
    // and M10 (Oct), M11 (Nov), M12 (Dec) are overdue as of Dec 20, 2026:
    // Actually match the exact numbers from Section 4 example:
    // Oct due = 5,000 (paid 0 => 5,000), Nov due = 6,000 (paid 2,000 => 4,000), Dec due = 6,000 (paid 0 => 6,000) -> Total overdue = 15,000.
    // Withdrawal occurred on Month 10 (Oct), so Oct = 5,000 pre-draw + Nov & Dec = 6,000 post-draw!
    const chit = makeFixedChit({
      firstDueDate: '2026-01-05',
      isWithdrawn: true,
      disbursedMonth: 10, // M10 = Oct (₹5,000), M11 = Nov (₹6,000), M12 = Dec (₹6,000)
    });
    const receipts = [
      // M1..M9 fully paid -> must NEVER appear in overdue
      ...Array.from({ length: 9 }, (_, i) => ({
        receiptNumber: `REC-M${i + 1}`,
        chitId: chit.chitId,
        monthNum: i + 1,
        amount: 5000,
        receiptDate: new Date(2026, i, 5),
        status: 'ACTIVE',
      })),
      // M11 (Nov) partial payment of 2,000
      {
        receiptNumber: 'REC-M11-PART',
        chitId: chit.chitId,
        monthNum: 11,
        amount: 2000,
        receiptDate: new Date(2026, 10, 10),
        status: 'ACTIVE',
      },
    ];

    const res = computeChitFinancials({
      customer: baseCustomer,
      chit,
      receipts,
      asOfDate: new Date(2026, 11, 20), // Dec 20, 2026 -> Oct 5, Nov 5, Dec 5 have passed
    });

    const overdueRows = res.schedule.filter((r) => r.isOverdue);
    expect(overdueRows).toHaveLength(3);
    expect(overdueRows.map((r) => r.monthNumber)).toEqual([10, 11, 12]);
    // Oct
    expect(overdueRows[0].revisedDue).toBe(5000);
    expect(overdueRows[0].amountPaid).toBe(0);
    expect(overdueRows[0].outstandingDue).toBe(5000);
    expect(overdueRows[0].status).toBe('OVERDUE');
    // Nov (partial payment AFTER due date must stay OVERDUE with isPartial=true)
    expect(overdueRows[1].revisedDue).toBe(6000);
    expect(overdueRows[1].amountPaid).toBe(2000);
    expect(overdueRows[1].outstandingDue).toBe(4000);
    expect(overdueRows[1].isPartial).toBe(true);
    expect(overdueRows[1].status).toBe('OVERDUE');
    // Dec
    expect(overdueRows[2].revisedDue).toBe(6000);
    expect(overdueRows[2].amountPaid).toBe(0);
    expect(overdueRows[2].outstandingDue).toBe(6000);
    expect(overdueRows[2].status).toBe('OVERDUE');

    // Combined KPI check
    expect(res.kpis.totalOverdueAmount).toBe(15000);
    expect(res.kpis.overdueInstallmentsCount).toBe(3);
    expect(res.kpis.paidInstallmentsCount).toBe(9);
    expect(res.kpis.pendingInstallmentsCount).toBe(8); // M13..M20 future months not due yet
    expect(res.kpis.totalAmountPaid).toBe(9 * 5000 + 2000); // 47,000
    expect(res.kpis.remainingBalance).toBe(res.kpis.totalPayableWithInterest - 47000);
  });

  test('Scenario 7, 8, 9 & 10: Admin updates Month 1, Month 10, Month 20, and all 20 installments independently with NO substring collision (Month 1 vs 10..19)', () => {
    // Verify extractMonthNumberFromReceipt strictly distinguishes "Month 1" from "Month 10 Installment"
    expect(extractMonthNumberFromReceipt({ description: 'Month 1 Installment Payment' }, 20)).toBe(1);
    expect(extractMonthNumberFromReceipt({ description: 'Month 10 Installment Payment' }, 20)).toBe(10);
    expect(extractMonthNumberFromReceipt({ description: 'Month 19 Installment Payment' }, 20)).toBe(19);
    expect(extractMonthNumberFromReceipt({ monthNum: 20, description: 'Month 1 note' }, 20)).toBe(20);

    // Update Month 10 and Month 20 ONLY (leaving Month 1, 2..9, 11..19 unpaid!)
    const chit = makeFixedChit();
    const sparseReceipts = [
      { receiptNumber: 'R10', chitId: chit.chitId, description: 'Month 10 Installment', amount: 5000, receiptDate: new Date(2026, 9, 5), status: 'ACTIVE' },
      { receiptNumber: 'R20', chitId: chit.chitId, description: 'Month 20 Installment', amount: 5000, receiptDate: new Date(2027, 7, 5), status: 'ACTIVE' },
      { receiptNumber: 'R1', chitId: chit.chitId, description: 'Month 1 Installment', amount: 5000, receiptDate: new Date(2026, 0, 5), status: 'ACTIVE' },
    ];

    const resSparse = computeChitFinancials({
      customer: baseCustomer,
      chit,
      receipts: sparseReceipts,
      asOfDate: new Date(2026, 1, 1),
    });

    expect(resSparse.schedule[0].status).toBe('PAID'); // M1
    expect(resSparse.schedule[1].status).toBe('DUE');  // M2 untouched
    expect(resSparse.schedule[9].status).toBe('PAID'); // M10 updated independently
    expect(resSparse.schedule[10].status).toBe('DUE'); // M11 untouched (no substring leak!)
    expect(resSparse.schedule[18].status).toBe('DUE'); // M19 untouched
    expect(resSparse.schedule[19].status).toBe('PAID'); // M20 updated independently
    expect(resSparse.kpis.paidInstallmentsCount).toBe(3);

    // Now simulate updating all 20 installments individually with varied modes/dates
    const all20Receipts = Array.from({ length: 20 }, (_, i) => ({
      receiptNumber: `IND-${i + 1}`,
      chitId: chit.chitId,
      monthNum: i + 1,
      amount: 5000,
      receiptDate: new Date(2026, i, 3),
      paymentMethod: i % 2 === 0 ? 'CASH' : 'UPI',
      status: 'ACTIVE',
    }));
    const resAll20 = computeChitFinancials({
      customer: baseCustomer,
      chit,
      receipts: all20Receipts,
      asOfDate: new Date(2026, 5, 1),
    });
    expect(resAll20.kpis.paidInstallmentsCount).toBe(20);
    expect(resAll20.kpis.remainingBalance).toBe(0);
    expect(resAll20.schedule.every((r, idx) => r.payments.length === 1 && r.payments[0].receiptNumber === `IND-${idx + 1}`)).toBe(true);
  });

  test('Scenario 11 & 12: Multiple & partial payments per month; editing or deleting one payment isolates impact solely to that month', () => {
    const chit = makeFixedChit();
    const initialReceipts = [
      { _id: 'rec1', receiptNumber: 'REC-M4-A', chitId: chit.chitId, monthNum: 4, amount: 2000, receiptDate: new Date(2026, 3, 2), status: 'ACTIVE' },
      { _id: 'rec2', receiptNumber: 'REC-M4-B', chitId: chit.chitId, monthNum: 4, amount: 3000, receiptDate: new Date(2026, 3, 4), status: 'ACTIVE' },
      { _id: 'rec3', receiptNumber: 'REC-M5-A', chitId: chit.chitId, monthNum: 5, amount: 5000, receiptDate: new Date(2026, 4, 4), status: 'ACTIVE' },
    ];

    const beforeDelete = computeChitFinancials({
      customer: baseCustomer,
      chit,
      receipts: initialReceipts,
      asOfDate: new Date(2026, 3, 1),
    });

    expect(beforeDelete.schedule[3].payments).toHaveLength(2);
    expect(beforeDelete.schedule[3].amountPaid).toBe(5000);
    expect(beforeDelete.schedule[3].status).toBe('PAID');
    expect(beforeDelete.schedule[4].status).toBe('PAID');

    // Delete REC-M4-B (3,000) -> only Month 4 becomes PARTIALLY_PAID (2,000/5,000), Month 5 remains untouched PAID (5,000)
    const afterDelete = computeChitFinancials({
      customer: baseCustomer,
      chit,
      receipts: initialReceipts.filter((r) => r.receiptNumber !== 'REC-M4-B'),
      asOfDate: new Date(2026, 3, 1), // Apr 1 before Apr 5 due date -> PARTIALLY_PAID
    });

    expect(afterDelete.schedule[3].payments).toHaveLength(1);
    expect(afterDelete.schedule[3].amountPaid).toBe(2000);
    expect(afterDelete.schedule[3].outstandingDue).toBe(3000);
    expect(afterDelete.schedule[3].status).toBe('PARTIALLY_PAID');
    expect(afterDelete.schedule[4].amountPaid).toBe(5000);
    expect(afterDelete.schedule[4].status).toBe('PAID');
    expect(afterDelete.kpis.totalAmountPaid).toBe(7000);
  });

  test('Scenario 13 & 14: Multi-chit isolation on same customer (same group, different ticket/chitId) & backend API endpoints work cleanly', async () => {
    const chitA = makeFixedChit({ chitId: 'CHIT-SEAT-A', ticketNumber: '1' });
    const chitB = makeFixedChit({ chitId: 'CHIT-SEAT-B', ticketNumber: '2', scheme: 'Regular', monthlyInstallment: 5000 });

    const allReceiptsForCustomer = [
      { receiptNumber: 'REC-A-M1', customerId: baseCustomer._id, chitId: 'CHIT-SEAT-A', ticketNumber: '1', monthNum: 1, amount: 5000, receiptDate: new Date(2026, 0, 4), status: 'ACTIVE' },
      { receiptNumber: 'REC-A-M2', customerId: baseCustomer._id, chitId: 'CHIT-SEAT-A', ticketNumber: '1', monthNum: 2, amount: 5000, receiptDate: new Date(2026, 1, 4), status: 'ACTIVE' },
      { receiptNumber: 'REC-B-M1', customerId: baseCustomer._id, chitId: 'CHIT-SEAT-B', ticketNumber: '2', monthNum: 1, amount: 5000, receiptDate: new Date(2026, 0, 4), status: 'ACTIVE' },
    ];

    // Strict filter by chitId simulates FinancialService.getChitFinancials seat isolation
    const finA = computeChitFinancials({
      customer: baseCustomer,
      chit: chitA,
      receipts: allReceiptsForCustomer.filter((r) => r.chitId === chitA.chitId),
      asOfDate: new Date(2026, 1, 1),
    });
    const finB = computeChitFinancials({
      customer: baseCustomer,
      chit: chitB,
      receipts: allReceiptsForCustomer.filter((r) => r.chitId === chitB.chitId),
      asOfDate: new Date(2026, 1, 1),
    });

    expect(finA.kpis.totalAmountPaid).toBe(10000);
    expect(finA.kpis.paidInstallmentsCount).toBe(2);
    expect(finB.kpis.totalAmountPaid).toBe(5000);
    expect(finB.kpis.paidInstallmentsCount).toBe(1);

    // Controller contract verification without ephemeral socket binding
    const getSpy = jest.spyOn(FinancialService, 'getChitFinancials').mockResolvedValueOnce(finA);
    const overdueSpy = jest.spyOn(FinancialService, 'getGlobalOverdueReport').mockResolvedValueOnce({
      totalOverdueAmount: 15000,
      totalOverdueMonths: 3,
      affectedCustomersCount: 1,
      affectedChitsCount: 1,
      totalCollected: 47000,
      totalExpected: 110000,
      items: [],
    });
    const paySpy = jest.spyOn(FinancialService, 'recordInstallmentPayment').mockResolvedValueOnce({
      receipt: { receiptNumber: 'REC-10', monthNum: 10, amount: 5000 } as any,
      financials: finA,
    });
    const withdrawSpy = jest.spyOn(FinancialService, 'updateChitWithdrawalOrAgreement').mockResolvedValueOnce(finA);

    const next: NextFunction = jest.fn();

    const getRes = makeMockRes();
    await FinancialController.getChitFinancials(
      { params: { chitId: 'CHIT-SEAT-A' }, query: {} } as unknown as Request,
      getRes,
      next
    );
    expect(getRes.statusCode).toBe(200);
    expect(getRes.body.success).toBe(true);
    expect(getRes.body.data.kpis.totalAmountPaid).toBe(10000);

    const overdueRes = makeMockRes();
    await FinancialController.getOverdueBreakdown(
      { query: {} } as unknown as Request,
      overdueRes,
      next
    );
    expect(overdueRes.statusCode).toBe(200);
    expect(overdueRes.body.data.totalOverdueAmount).toBe(15000);
    expect(overdueRes.body.data.totalOverdueMonths).toBe(3);

    const payRes = makeMockRes();
    await FinancialController.recordInstallmentPayment(
      {
        params: { chitId: 'CHIT-SEAT-A' },
        body: { monthNumber: 10, amount: 5000, paymentMode: 'UPI', receiptNo: 'REC-10' },
      } as unknown as Request,
      payRes,
      next
    );
    expect(payRes.statusCode).toBe(201);
    expect(payRes.body.data.receipt.monthNum).toBe(10);

    const withdrawRes = makeMockRes();
    await FinancialController.updateWithdrawalOrAgreement(
      {
        params: { chitId: 'CHIT-SEAT-A' },
        query: {},
        body: { isWithdrawn: true, disbursedMonth: 5, postDrawInterestPct: 1 },
      } as unknown as Request,
      withdrawRes,
      next
    );
    expect(withdrawRes.statusCode).toBe(200);
    expect(next).not.toHaveBeenCalled();

    getSpy.mockRestore();
    overdueSpy.mockRestore();
    paySpy.mockRestore();
    withdrawSpy.mockRestore();
  });

  test('DMY date format (DD-MM-YYYY) parses accurately for member enrollment firstDueDate', () => {
    const finDmy = computeChitFinancials({
      customer: baseCustomer,
      chit: makeFixedChit({ firstDueDate: '08-12-2026', dueDayOfMonth: 8 }),
      receipts: [],
      asOfDate: new Date(2026, 11, 1),
    });
    expect(finDmy.schedule[0].dueDateIso).toBe('2026-12-08');
    expect(finDmy.schedule[1].dueDateIso).toBe('2027-01-08');
  });
});
