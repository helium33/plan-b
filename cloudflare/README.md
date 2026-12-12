# Plan B Vision on Cloudflare

## Existing plan-b Worker (workers.dev)

Keep the current Worker URL. Under Settings → Build, use the GitHub main branch, root directory, build command `npm run build:worker` and deploy command `npm run deploy:worker`. Set NODE_VERSION=22 and the six Firebase VITE_FIREBASE_* web values in **Build variables** before rebuilding. Use the newest commit containing these scripts. The deploy command targets the plan-b Worker. Use production settings only on main. Avoid deploying preview branches with the production command.

Workers Static Assets serves dist-worker/public, with SPA navigation fallback. Only /api/* goes to the server module first. The server bundle sits outside that public directory. Wrangler inherits the PLAN_B D1 binding or provisions one if allowed. Inspect Bindings after deployment. If provisioning is denied, bind a dedicated D1 database as PLAN_B from the dashboard and retry. Do not attach the POS database.

Follow the Firebase authorized domain and notification steps below using your actual workers.dev host and Worker runtime settings. Keep Resend and Telegram credentials in **Variables and Secrets** on the Worker, separate from build variables. Do not upload the Pages ZIP to the Worker. Verify /api/push/key returns publicKey and GET /api/order-alert returns HTTP 405 with a POST requirement. These checks do not place orders or verify external delivery. Automatic daily reminders still require the separate scheduled Worker.

## Cloudflare Pages (pages.dev)

Choose Workers & Pages → Create application → Pages. A Direct Upload project cannot later be switched to native Git integration. The Netlify site can stay online during testing.

## GitHub auto deploy

1. Choose Connect to Git and select helium33/plan-b, branch main, repository root, framework preset None.
2. Use build command `npm run build:pages`, output directory `dist` and NODE_VERSION=22.
3. Supply the six VITE_FIREBASE_* Web settings from the existing store (see .env.example, measurement ID optional). Keep sample catalogue and emulator switches off. Copy any customized public Cloudinary preset and other overrides.
4. Deploy. Disable preview builds or give them their own Firebase project, D1 and test credentials. Keep production secrets limited to production.

## Direct Upload

With Node 22 and the production Firebase web settings in .env.production.local, run `npm ci`, then `npm run build:pages`. Upload the contents of dist as one ZIP with index.html, _worker.js, _routes.json and _headers at the root. The prepared ZIP already includes the Firebase web settings and needs no build. Keep server secrets out of the ZIP.

Pages handles React routes through the SPA fallback. Keep the project free of a top-level 404.html. Only /api/* uses the Worker. The regular `npm run build` remains the Netlify build.

## Finish production setup for either method

- In Firebase → Authentication → Settings → Authorized domains, add the actual host Pages assigned, e.g. your-project.pages.dev without a scheme or path. Add any custom hostname too. Keep the current Firebase authDomain. Update API-key referrer restrictions if applicable.
- Hosting does not publish Firestore rules. Check the live rules allow paired webOrders and users/{uid}/orders writes and the seen transition. Compare against firestore.storefront.rules for a standalone storefront or firestore.rules for the shared POS database. Preserve the POS rules and verify both project IDs before making changes.
- Create an empty D1 database e.g. plan-b-notifications. In Pages → Settings → Bindings add a D1 database with production binding name **PLAN_B**. The Worker creates its table. Firebase remains the order store. D1 stores push subscriptions, VAPID credentials, reminder state, rate limits and order delivery markers. Restrict D1 access.
- In Pages → Settings → Variables and Secrets, use Secret for RESEND_API_KEY, ORDER_TELEGRAM_TOKEN and ORDER_TELEGRAM_CHAT_ID (a numeric private admin chat the bot can reach). Replace previously exposed credentials first, including on Netlify if still used. Never prefix server secrets with VITE_. Each channel can operate independently. Use a verified Resend sender in ORDER_EMAIL_FROM unless the default test sender can send to the owner. Set ORDER_SITE_URL to the production HTTPS URL to pin links to that host.
- Redeploy after configuring production (upload the same ZIP again for Direct Upload). Visit /api/push/key and expect JSON containing only publicKey. Check /sign-in and /admin/orders on refresh. Re-enable Web Push on the new domain. Browser sessions, local drafts and push subscriptions are local to each origin.
- Check a test order with a test account before sharing the link. Verify both order views and receipt on each configured channel. Notification failures do not undo a saved order. Without D1 and secrets there are no external order alerts. Push delivery to large lists is subject to Workers per-request limits.

## Optional background schedules

Pages serves immediate alerts, broadcasts, manual reminder runs and frame checks after an upload. For periodic checks and morning reminders, copy cron.example.toml to cron.local.toml in this folder. Set the same D1 name, ID and Firebase project. Run `npx wrangler deploy --config cloudflare/cron.local.toml` from the repo root authenticated to the same Cloudflare account. For payment reminders configure a read-only Firebase service account via Admin → Credit (stored in D1), or set FIREBASE_SERVICE_ACCOUNT as a secret on both Pages and the scheduled Worker. Normal checkout needs no service account.

## Local verification

Run `npm run typecheck`, `npx tsc -p netlify/tsconfig.json`, `node --test tests/*` and `npm run build:pages`. Tests use local D1 and mock outbound requests. To exercise the bundle locally use `npx wrangler pages dev dist --d1 PLAN_B --compatibility-date=2026-03-01`. Use a test Firebase project and a test HTTPS ORDER_SITE_URL for end-to-end checkout.
