import { Router } from 'express';
import { CustomerController } from './customer.controller';

const router = Router();

// Public route for customer registration
router.post('/', CustomerController.createCustomer);

// Public route for customer login
router.post('/login', CustomerController.customerLogin);

// FCM push token registration for background native notifications
router.post('/fcm-token', CustomerController.registerFcmToken);

// Public route to track chit subscription
router.get('/track', CustomerController.trackChit);
router.post('/track', CustomerController.trackChit);

// Customer list (allows filtering by status, search, etc.)
router.get('/', CustomerController.getCustomers);
router.get('/:id', CustomerController.getCustomerById);

// Update customer status or details (e.g. approve / reject / modify)
router.patch('/:id/status', CustomerController.updateCustomerStatus);
router.patch('/:id', CustomerController.updateCustomerStatus);

// Chit Enrollment & Allocation for customer
router.post('/:id/chits', CustomerController.addChitToCustomer);
router.patch('/:id/chits', CustomerController.addChitToCustomer);
router.delete('/:id/chits', CustomerController.removeChitFromCustomer);

// Delete customer
router.delete('/:id', CustomerController.deleteCustomer);

export default router;
