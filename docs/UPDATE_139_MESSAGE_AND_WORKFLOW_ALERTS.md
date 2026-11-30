# Update 139 — Visual and sound alerts

Previously, Team hub showed unread chat counts and required bulletin acknowledgements, without sound or a flashing tab. The counter checks paused in background tabs.

Signed-in Business Manager pages now show a notification control with **Enable alert sound / Mute alert sound**, a summary of unread activity, a gently pulsing chat/menu indicator and an alternating browser-tab title. The indicators persist while activity is unread. Reduced-motion preferences use a steady outline and title instead of animation.

Covered activity:

- Incoming direct chat messages, including a new message when the total unread count has not increased.
- Published bulletin posts and revised posts. Drafts and the employee's own published edits do not alert that employee. Opening a visible bulletin page clears the unread marker for the displayed versions; **I have read this** remains a separate required acknowledgement.
- Customer quote and proof responses already routed to that employee, their assigned manager and administrators. Existing recipient permissions are unchanged. This release does not add production-job assignment notifications or enable automatic overdue reminders.

Staff should refresh their open pages and click **Enable alert sound** to hear a short confirmation chime. The preference is saved per account on that browser. Browser permission and interaction rules still apply; the control explains when sound is blocked. New arrivals chime once, with nearby alerts combined and repeated polls silent. Supported browsers coordinate sound across tabs, so the same alert is not played in every open Business Manager tab. No message text is placed in the tab title or browser storage.

Keep Business Manager open and signed in. Checks run about every 8 seconds for Team hub and 15 seconds for customer responses. Background, sleeping or disconnected browsers may delay them. These are browser-page alerts, not operating-system push notifications when the app is closed.

## Implementation and validation

- The existing account/network/device gate remains in use. A private notification function adds recipient-scoped message and bulletin sequence/count data; its public wrapper uses SECURITY INVOKER. The bulletin-seen table has RLS enabled, no direct client grants and an explicit deny policy. Its keys cannot be changed for another account through the API.
- Bulletin view markers are notification state, separate from acknowledgement records, message history, HR content and the encrypted business backups. Losing view markers would make a bulletin appear unread again; it does not lose or change the bulletin or its acknowledgement.
- Isolated SQL tests: migration replay, recipient isolation, own-post/draft exclusion, new bulletin versions, separate acknowledgements, stale and invalid view requests, anonymous/direct-table denial and office-network gate.
- Browser-DOM tests: sound opt-in/mute, blocked audio, no repeat chimes for old alerts, same-count incoming messages, coalescing and cross-tab deduplication, reduced motion, tab-title restoration, clear-on-logout/account isolation, background polling, and bulletin visibility/acknowledgement separation.
- Flask route tests: authentication/origin checks, correct notification RPC routing, and shared alert assets on dashboard, quotes, invoices, proofs, catalogues, production, HR and training pages.
- Existing administrator title/time forms and customer-response screens pass regression checks. All messages, acknowledgements and sound events used by automated tests are synthetic; no live staff message or customer email is sent.

Apply `supabase/migrations/20261130154306_team_attention_alerts_139.sql` before deploying the application source. No API key, paid service or runtime-setting change is needed.
