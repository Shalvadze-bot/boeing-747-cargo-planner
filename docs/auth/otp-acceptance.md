# V71 — Email OTP acceptance / rollout

This release replaces the V70 independent password UI and worker login/signup routes with email code request and verification. Existing V69 deployment/audience stays unchanged. No password is created for Murat or Taha. No new registration form; admin authorizes subscriber email first. The pending verified-email enrollment for Murat can bind only after the trusted worker receives a successful Supabase verification for the exact challenge and address. Existing cargo owner IDs remain unchanged.

## Hosted Auth configuration — required before enabling
- Confirm Email ON; email provider ON; OTP length 6, expiration 600 seconds, resend interval >=60 seconds. Verify the actual values in the hosted project.
- Both Magic Link and Confirm Signup templates must contain the six-digit {{ .Token }} (not an authentication link); existing users and first-time sign-ins may use different templates.
- Verify custom SMTP (including sender/domain and deliverability to both approved mailboxes). Supabase's built-in sender has restricted recipients and low throughput. No SMTP credentials belong in the source.
- Keep CARGO_AUTH_MODE=legacy and CARGO_AUTH_OTP=off until the hosted settings are confirmed. When testing on the current custom audience use CARGO_AUTH_MODE=on and CARGO_AUTH_OTP=on with the private/custom canary. Do not make Public.
- Test a code received by Taha and another received by Murat, entered privately by each; no sharing codes. Verify 8/3 original lists, unique roles, history read/save and independent logout. Test an authorized subscriber and an unknown/disabled address. Then test guest 3D without a login boundary before any public release; no saved list should be exposed.

## Server controls
- Request only registry-approved emails, generic status for unknown/disabled/cooldown/provider failure. Do not log codes, tokens or raw upstream errors. A uniform body is not a guarantee against timing inference.
- Database challenge expires after 10 minutes, 60-second resend cooldown, 5 verification attempts per challenge. Supabase provider rate limits apply as an additional layer.
- Challenge and session cookies are HttpOnly/Secure/SameSite=Strict. No password exchange, no refresh token sent to browser. Session registration only after successful provider verification; password-session JWTs cannot access V71. Sessions expire after at most one hour and every protected request checks active Auth session and registry role.
- Existing V70 legacy password routes are absent from V71. Existing database gateway is unchanged. Restoring V69 requires no cargo data conversion.
- SQL fixture tests roll back temporary session, challenge, worker digest and changes; do not send actual mail. End-to-end delivery remains a separate acceptance requirement.

## Rollback
Keep the previous custom audience. Restore V69 or the V70 candidate as appropriate; set CARGO_AUTH_OTP=off. V71 tables and pending flags are additive and can remain without affecting V69. Never delete users or cargo data for auth rollback. Existing V69 checkpoint includes 17 tables.
