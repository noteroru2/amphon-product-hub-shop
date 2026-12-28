# Shop V2 provider acceptance

Keep public checkout and its Stripe keys unchanged. Never use live payment data, customer orders or a banking app to pay a QR. Do not save tokens, QR images, checkout URLs or secrets in logs or evidence.

## Isolated Stripe integration

From shop/ with dependencies installed, run `node --test scripts/shop-v2.test.mjs`, `node scripts/stripe-sandbox.mjs --offline` and `npm run build`. Offline uses synthetic signatures and session readback. It cannot prove provider acceptance.

1. Use a dedicated Stripe sandbox with card and PromptPay enabled. Run `stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded --forward-to http://127.0.0.1:4242/webhooks/stripe` in test mode.
2. Inject SHOP_TEST_STRIPE_KEY and SHOP_TEST_WEBHOOK_SECRET from secure storage into the local process only. Use a sandbox key with Checkout write and read access including expanded PaymentIntent and Charge, and the matching listener signing secret.
3. Run `node scripts/stripe-sandbox.mjs` and open http://127.0.0.1:4242 on that machine. Use the Stripe test UI for THB 100. Test card approval, decline, 3DS cancel and completion, PromptPay simulation and cancellation. For cancellation or failure ensure the order never displays verified paid. Check Dashboard and listener delivery separately.
4. Test eligible wallets via Card on a compatible device in the same local setup. Verify the method in the test charge and require apple_pay or google_pay in the terminal for the respective wallet. A card success alone proves neither wallet. Check Stripe payment method configuration and account eligibility if absent.
5. Record only test event IDs, method, amount, outcome and time. Stop both processes and clear temporary credentials.

The runner executes the Worker session builder and signature/event handler with in-memory orders. It never calls the production database. Full acceptance also needs an isolated deployment with test inventory and staging Supabase. Check guest and member carts, reservation, single paid transition on redelivery, order history, retry, expiry and stock release there.

## LINE Login

Keep PUBLIC_SHOP_LINE_LOGIN unset until verified. Use a LINE Login web channel in development with test users. Set the LINE callback to the staging project's https://PROJECT.supabase.co/auth/v1/callback and allow only the exact staging /account/oauth-callback/ URL in Supabase. Configure custom OAuth2 provider custom:line with channel ID and secret in Supabase only.

- Authorization https://access.line.me/oauth2/v2.1/authorize
- Token https://api.line.me/oauth2/v2.1/token
- User info https://api.line.me/oauth2/v2.1/userinfo
- Scopes openid profile. Verify sub mapping and optional email support.

Build staging with PUBLIC_SHOP_LINE_LOGIN=true and explicit staging Supabase URL and publishable key. Verify consent, refusal, missing tokens, logout, refresh, login from checkout with cart retained, and Google regression. Confirm accounts without verified email can check out as guests and cannot see other purchase histories. Do not infer account ownership from display name or unverified email. Verify handling of email-less profiles before release. Repeat provider setup with production callbacks before enabling the flag in the production build. Roll back by unsetting it and rebuilding.

## 2026-12-28 provider check

Amphon Trading Stripe Test Mode, hosted Payment Link, THB 100 per attempt. The link was deactivated after testing.

- Declined test card displayed an error. Retrying with a success fixture completed checkout.
- 3D Secure 2 failure displayed an authentication error. A new challenge completed successfully.
- Simulated PromptPay scan and authorization completed. A separate expired test QR showed an expiry message.
- Dashboard showed three payments totaling THB 300 in test mode. No live payment was initiated.
- Apple Pay enabled in test settings. Both hosted Stripe domains active. No wallet charge verified. Google Pay remains off by owner request.

This verifies provider behavior only. Shop session creation, real webhook delivery to staging, persistence, and stock still need separate acceptance.

## LINE development-channel check

The dedicated AMPHON SHOP channel remains in Developing. Supabase lists custom:line as enabled OAuth2. For manual configuration, the Dashboard also required Issuer URL https://access.line.me. The approved channel administrator tested the Supabase authorization URL with the production Shop callback. Profile consent, redirect to /account/, custom:line identity, session persistence after reload, and Shop logout passed. This created a real Shop membership. No public login button or channel publication was part of the test.

Before rollout verify the new button on a preview build, cancellation, the checkout return path with cart, and unverified-email guest handling. Publish the channel for general access only at release. The existing production callback uses Google-specific wording until this PR ships.
