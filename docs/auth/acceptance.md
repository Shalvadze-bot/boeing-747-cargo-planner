# AUTH-01–07 acceptance
- AUTH-01: V69 (64f34b5df18aaa1b92f2bd8d472291158f988a4b) retained. 11/11 lists with revision backups; separate 17-table private checkpoint.
- AUTH-02: Independent Supabase email/password session (server validates Auth user and active session; HttpOnly Secure cookie; no refresh token stored). Sign-up is disabled until email confirmation and SMTP are verified.
- AUTH-03: Additive member registry; Taha bound to existing verified account link (8 lists), Murat pending independent email verification (3 lists remain unchanged). The existing gateway retains original owner IDs.
- AUTH-04: Admin/subscriber enforcement on server; no privilege from client metadata or forged Sites headers. Guest may access only bundled profile and in-memory PMC interface.
- AUTH-05: Admin panel can authorize/disable subscriber email addresses; no admin elevation from client, and no access to other accounts' cargo by virtue of admin role.
- AUTH-06: Local account/guest isolation and auth route fixture tests; database snapshot verification. See tests/auth-isolation.test.mjs.
- AUTH-07: **Not cleared for Public.** Must verify Supabase Confirm Email and custom SMTP / allowed redirect URLs; create verified Murat account and bind its exact auth ID before enabling; test sign-in, logout, revoked JWT, subscriber cross-account denied, actual 8+3 list read/save/history and guest 3D in two independent browser profiles. Validate public access without a ChatGPT account only after these checks. Public launch is blocked until all checks pass.
- Current session design is deliberately limited to a one-hour access token (re-login after expiry); subscription billing not implemented.
- Rollback: restore custom access, redeploy V69, optionally revoke auth RPC using disable-independent-auth.sql. New account entries and newly saved plans are retained.
