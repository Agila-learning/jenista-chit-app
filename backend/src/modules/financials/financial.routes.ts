import { Router } from 'express';
import { FinancialController } from './financial.controller';

const router = Router();

router.get('/overdue', FinancialController.getOverdueBreakdown);
router.get('/customers/:customerId', FinancialController.getCustomerFinancialSummary);
router.get('/chits/:chitId', FinancialController.getChitFinancials);
router.post('/chits/:chitId/payments', FinancialController.recordInstallmentPayment);
router.patch('/chits/:chitId/withdrawal', FinancialController.updateWithdrawalOrAgreement);
router.patch('/chits/:chitId/agreement', FinancialController.updateWithdrawalOrAgreement);
router.patch('/receipts/:receiptId', FinancialController.updateReceiptPayment);
router.delete('/receipts/:receiptId', FinancialController.deleteReceiptPayment);

export default router;
