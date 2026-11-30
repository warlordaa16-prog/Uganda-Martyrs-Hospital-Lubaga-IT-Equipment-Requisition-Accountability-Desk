import express from 'express';
import { db } from '../db.ts';
import { sweepExpirationsAndOverdue } from '../lifecycle.ts';
import { type AuthenticatedRequest, requireAuth } from '../security.ts';

const router = express.Router();

router.use(requireAuth);

router.get('/', (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  sweepExpirationsAndOverdue();

  const notifications = db.prepare(`
    SELECT id, type, title, message, related_entity_type, related_entity_id,
           is_read, email_status, email_error, created_at, read_at
    FROM notifications
    WHERE user_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT 100
  `).all(req.user.id);

  const unreadCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM notifications WHERE user_id = ? AND is_read = 0').get(req.user.id) as {
      cnt: number;
    }
  ).cnt;

  res.json({ notifications, unreadCount });
});

router.post('/:id/read', (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  const id = Number(req.params.id);
  const result = db.prepare(`
    UPDATE notifications
    SET is_read = 1, read_at = datetime('now')
    WHERE id = ? AND user_id = ?
  `).run(id, req.user.id);

  if (result.changes === 0) {
    res.status(404).json({ error: 'Notification not found.' });
    return;
  }
  res.json({ ok: true });
});

router.post('/read-all', (req: AuthenticatedRequest, res) => {
  if (!req.user) return;
  db.prepare(`
    UPDATE notifications
    SET is_read = 1, read_at = datetime('now')
    WHERE user_id = ? AND is_read = 0
  `).run(req.user.id);
  res.json({ ok: true });
});

export default router;
