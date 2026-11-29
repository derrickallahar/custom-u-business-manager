# Quote email buttons — release 134

New quote emails display three branded buttons beneath the sender's message: **Approve quote**, **Request changes**, and **Decline quote**. The exact PDF remains attached. Each button opens the private response page with that choice selected. Request changes focuses the required notes field. Customers who already reviewed the attachment can confirm without opening the PDF again.

The page still requires the customer's name and explicit confirmation. Opening a link, including an email scanner's visit, cannot save a decision. Revised, expired and already answered quote controls remain unchanged. Notifications continue to go to the administrator, assigned manager and sender after a response is submitted.

HTML is generated from the retained message and its server-generated review link, with all customer/sender text escaped. The plaintext fallback retains the existing review link. Invoice and catalogue email transport, PDF bytes, duplicate-send protection and saved email records are unchanged. Previously sent emails cannot change appearance. No database migration or runtime setting is needed.

The staff pre-send review displays the same three action labels as a non-clickable preview. Editing the message clears the review as before.

Validated HTML/text/attachment payloads using a fake email transport; action destinations and names; HTML escaping; notes focus and required validation; explicit confirmation and no automatic submission; old/closed/invalid link behavior; pre-send preview and reset; and existing response and document-preview regression tests. No real email was sent by these checks.

Provider reference: [Resend send-email API — HTML and plaintext body fields](https://resend.com/docs/api-reference/emails/send-email).
