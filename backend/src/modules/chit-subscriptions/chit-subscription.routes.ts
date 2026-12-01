import { Router } from 'express';
import { ChitSubscriptionController } from './chit-subscription.controller';

const router = Router();

router.get('/', ChitSubscriptionController.listSubscriptions);
router.post('/', ChitSubscriptionController.createSubscription);
router.delete('/:chitId', ChitSubscriptionController.deleteSubscriptionByChitId);

export default router;
