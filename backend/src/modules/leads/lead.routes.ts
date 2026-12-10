import { Router } from 'express';
import { LeadController } from './lead.controller';

const router = Router();

router.get('/', LeadController.getLeads);
router.post('/', LeadController.createLead);
router.patch('/:id', LeadController.updateLead);
router.delete('/:id', LeadController.deleteLead);

export default router;
