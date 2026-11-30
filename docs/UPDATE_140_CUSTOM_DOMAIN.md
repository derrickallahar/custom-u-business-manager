# Custom U address change — release 140

The requested address is **https://manager.custom-u.com**. Wix now has an additive CNAME pointing that hostname to `squid-app-czr39.ondigitalocean.app`; the main website and mail records were not changed. The owner confirmed that DigitalOcean lists the new domain as active and verified.

## Switch after this release deploys

In the production app's runtime environment settings, change the existing value:

```text
CUSTOMU_PRODUCTION_ORIGIN=https://manager.custom-u.com
```

Save and deploy the change. Keep the existing starter domain attached, and keep all signing secrets and other settings unchanged. No database migration or data import is needed. The application generates password setup/recovery, quote/proof review and staff notification links from this setting.

The release is dormant while the old origin remains configured. Once the setting changes, ordinary GET/HEAD page requests to the exact old starter hostname redirect to the new hostname with their path and query intact. The redirect intentionally has no fragment so browsers retain the original emailed review/password token, as required by RFC 9110 section 10.2.2. It is temporary and not cached, allowing rollback. Old-host API calls and POSTs are rejected rather than replaying credentials or document changes. Unrecognised hosts and cross-origin requests remain rejected.

Existing customer emails and their signed tokens remain usable through the redirect while their normal expiry/revision rules still apply. Sessions, approved-browser cookies, and alert-sound preferences are hostname-specific: users sign in again; an administrator approves each staff browser on the new hostname using the existing approval flow. Network restrictions, staff permissions and mobile rules still apply. No existing device approval is copied or broadened.

## Verification

Tests cover old page and review/password link redirects; path/query escaping; unchanged quote/proof signatures; strict host/origin checks; rejection of old API requests/POSTs; new-domain sign-in and private-route authentication; approved-computer and office-network gates; and dormant/rollback behaviour. No live employee accounts, documents, punches or customer emails are changed by these tests.

After the runtime deployment, check the new login page, an old-host redirect and private API authentication, then have an administrator sign in and approve staff browsers on the new address.
