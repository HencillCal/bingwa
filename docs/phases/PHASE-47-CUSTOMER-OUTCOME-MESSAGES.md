# Phase 47 — Customer outcome messages

Osijo sent Bingwa Auto videos and asked to add every feature missing
from our app. Phase 47 ports Customer Messages.

## What was added
- Advanced Setup → Customer messages: five outcomes, each with its own
  switch and editable template (placeholders {bundle} {amount} {phone}
  {date} {shopName}): Failed, Unavailable offer, Plan/system disabled,
  Already recommended, Auto-scheduled. Completed already existed as
  the delivery confirmation SMS.
- All default OFF — no behaviour change until a seller enables one.
- Once-per-target queueing through the existing auto-SMS machinery
  (sellerAutoSms kinds extended, migration 0031); blacklisted numbers
  are never messaged; messages never claim a delivery.

## Real triggers (nothing fake-sends)
- Failed: executor final failure with no retry left.
- Already recommended: instead of Failed when the executor report says
  the bundle is already active/recommended on the number.
- Unavailable offer: till payment matched no waiting order.
- Plan/system disabled: scheduled package no longer available, or a
  till payment ignored because till processing is off.
- Auto-scheduled: a scheduled sale is created for the customer.

## Tests
stored-settings + settings suites pass, incl. defaults-off, queue-once
with placeholders filled, template length validation.
