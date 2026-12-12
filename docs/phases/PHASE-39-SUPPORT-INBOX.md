# Phase 39 — Contact form + suggestions inbox

Osijo asked (2026-12-12, screenshot of Support & Help): a contact form
where a seller writes a message that goes to his Gmail, and a suggestion
place where the admin can read everything in his panel and reply.

## What shipped
- `supportMessages` table (migration 0028): kind contact|suggestion,
  subject, message, status new|read|replied|closed, adminReply.
- Support & Help gains a "Write to us" card: Contact us / Suggestion
  tabs, optional subject, message, send with success/error states.
- Sending stores the message and emails the owner inbox
  (SUPPORT_INBOX_EMAIL, else first OWNER_EMAILS, else info@hencill.com)
  with sender name/email and shop.
- Admin panel gains "Messages & suggestions" at the top: new-count
  badge, All/Contact/Suggestions filter, full message, reply box —
  replies are stored and emailed to the seller in the branded Bingwa
  template; Mark read / Close actions.

## Verification
- Typecheck clean; email template tests pass.
- Migration applied live; live checks recorded in the deploy report.
