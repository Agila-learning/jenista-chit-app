import { Router } from 'express';
import { ReceiptController } from './receipt.controller';
import { authenticate } from '../../middleware/authenticate';
import { authorize } from '../../middleware/authorize';

const router = Router();

router.get('/', ReceiptController.getReceipts);
router.post('/', ReceiptController.createReceipt);
router.patch('/:id', ReceiptController.updateReceipt);
router.delete('/:id', ReceiptController.deleteReceipt);

export default router;
