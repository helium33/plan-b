# Plan B orders on Firebase Spark and Netlify

Check VITE_FIREBASE_PROJECT_ID on both production sites before changing rules. The storefront CLI default is sneaker-c6766 and the visionary POS CLI default is form-data-get. The live builds may override both.

- Separate projects use firestore.storefront.rules on the website only. Leave the POS database alone. A seven-day credit request needs manual review and posting in the POS. There is no automatic cross-project balance or inventory synchronization.
- For one shared project, reconcile firestore.rules with the deployed POS rules and keep both repositories synchronized. Test with a staging shop, blocked shop, unrelated buyer and verified owner. Check that submission and review update both documents together. Never publish the storefront-only file to a shared project.
- Before enabling notifications, confirm that the active rules require new reviewed history to match webOrders in the same batch. The old history-only rules cannot establish this.

## Deploy through Netlify

Use Node 22.12+ and npm ci in the repository root. Run npm run typecheck, npm run build and node --test functions/*.test.*. Deploy the repository with netlify.toml, including netlify/functions and functions/notice.js. Uploading dist alone omits the server function. Do not deploy the Firebase Functions alternative on Spark or run both delivery systems together.

Set the six VITE_FIREBASE_* web values from .env.example in Netlify. Make VITE_FIREBASE_PROJECT_ID available to builds and functions. Disable VITE_USE_SAMPLE_CATALOGUE and VITE_USE_FIREBASE_EMULATORS. Confirm VITE_TELEGRAM_HANDLE is auravision2914_mm and VITE_VIBER_NUMBER is 09777661886. Verify the receiving KPay account before taking transfers.

Add these variables in Netlify environment settings for Functions and redeploy. Never prefix secrets with VITE_.

- RESEND_API_KEY should be a fresh sending key. Revoke any exposed key. The test sender onboarding@resend.dev can send only to the Resend account owner. The fixed recipient is kyawwinhtun564@gmail.com. Otherwise set ORDER_EMAIL_FROM to a sender on a verified Resend domain.
- ORDER_TELEGRAM_TOKEN and ORDER_TELEGRAM_CHAT_ID enable Telegram independently. The admin must start the bot and use the numeric private chat ID. The public shop link is for buyer drafts. Viber uses manual sharing.

Check a staging order, the verified owner's /admin/orders inbox, Netlify function logs and provider delivery records. The checkout sends the ID after a successful write. Firestore authorizes the buyer's history read with their ID token. Netlify Blobs deduplicates by order and channel. The function accepts orders up to 15 minutes old and retries a failed provider once via the client. Delivery is best effort if the buyer closes the page immediately, a provider is unavailable or quotas run out. Reconcile the admin inbox even when no notification arrives. Adding keys later does not replay older orders.

Check every submitted total and transfer reference against actual stock, pricing and incoming payments before approving. KPay approval records a manual review and does not post a POS sale.
