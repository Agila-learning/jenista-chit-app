import { Router } from 'express';
import { ChatController } from './chat.controller';

const router = Router();

// Conversation and Messaging Endpoints
router.get('/conversations', ChatController.getConversations);
router.delete('/conversations/:conversationId', ChatController.deleteConversation);
router.get('/messages/:conversationId', ChatController.getMessages);
router.post('/messages', ChatController.sendMessage);
router.delete('/messages/:messageId', ChatController.deleteMessage);
router.patch('/messages/:conversationId/read', ChatController.markAsRead);

// Jenista Chits Stories Endpoints
router.get(['/stories', '/'], ChatController.getStories);
router.post(['/stories', '/'], ChatController.createStory);
router.post(['/stories/:id/view', '/:id/view'], ChatController.recordStoryView);
router.get(['/stories/:id/viewers', '/:id/viewers'], ChatController.getStoryViewers);
router.delete(['/stories/:id', '/:id'], ChatController.deleteStory);

export default router;


