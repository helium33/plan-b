  [Cloudflare Pages deployment and notification setup](cloudflare/README.md)


  # Eyewear Website Template Design

  This is a code bundle for Eyewear Website Template Design. The original project is available at https://www.figma.com/design/Ywbq5HbdPy4URUsWVBL1JA/Eyewear-Website-Template-Design.

  ## Running the code

  Run `npm i` to install the dependencies.

  Run `npm run dev` to start the development server.
  
  ## Production order approval on Cloudflare

  [Setup and operator guide in Burmese](cloudflare/POS-MM.md)

  Keep storefront Auth and orders on `sneaker-c6766` and the POS on
  `form-data-get`. The verified store owner reviews each sale under
  /admin/orders. The Worker uses the owner's ID token to load the immutable
  web order and a dedicated POS runtime credential to read POS data. A
  separate approval mode enables an atomic POS transaction. The transaction
  creates a private `planBWebOrders/{orderId}` link and a deterministic voucher
  alongside the stock movements, ledger, and audit log. Keep link documents
  inaccessible to clients. Payment status comes from the linked POS voucher,
  so the original storefront order remains an immutable snapshot.

  The owner searches POS shops under `/admin/credit`. On approval the Worker
  records seven-day credit, COD due on delivery within three days, or a
  verified KPay or bank receipt. Unshipped sales can be voided on the same
  order. Record a refund only after the buyer has actually received the funds.
  The Worker reconciles each receipt allocation and writes a negative payment
  for the refunded portion. It never transfers money. The POS link records
  the recipient for the private D1 inbox. Web Push delivery is optional.
  If a message write fails, checking the voucher again repairs the inbox.

  ## Other installations sharing one Firebase project

  In shared mode, this app and helium33/visionary use one database. A shop
  signed in here orders on credit straight into the POS: the order becomes an
  ordinary POS voucher (`channel: 'WEB'`), stock comes off `LOC-MAIN`, and the
  shop's balance goes up — in one atomic batch (`src/lib/pos/handle-purchase.ts`).
  Defective returns go the other way (`src/lib/pos/process-return.ts`).

  For a separate shared-project installation only, follow these steps.

  1. **Point both apps at the same Firebase project** (`VITE_FIREBASE_*` in each
     `.env.local`, and `.firebaserc` in each repo).
  2. **Compare and reconcile both rulesets first.** The two repos differ on
     web orders and discounts. A rules deploy replaces the entire ruleset.
     Test both applications before deploying the merged rules to the intended
     project. Deploy indexes from the POS repo.
  3. **Create accounts in the POS repo** with `npm run set-role`:
     - `npm run set-role -- owner@example.com ADMIN "Owner"` — everything
     - `npm run set-role -- rep@example.com SALES "Ko Zin"` — their assigned shops
     - `npm run set-role -- shop@example.com SHOP <shopId>` — one shop's own account
  4. **Link the catalogue to POS stock**: sign in here with the ADMIN account,
     open Admin → Frames, and press **Link now**. Frames are matched to POS
     products by model number; the page lists any it could not match.

  Roles in this app (`src/lib/rbac.ts`): a **shop** sees the catalogue, its own
  credit dashboard (`/credit`) and its own orders; a **sales rep** also chooses
  among their assigned shops and processes returns; an **admin** sees everything.
  Costs never reach a shop's device — the rules keep POS `products` staff-only.

  ## Notifications on the installed app

  The site is installable (`public/manifest.webmanifest`; on an iPhone, Share →
  Add to Home Screen) and sends standard Web Push notifications:

  - **New frames** — when frames are added (an upload in Admin, or the POS
    catalogue sync), every device that turned notifications on is told, in its
    own language, with a tap through to the frame. The app pings
    `POST /api/push/check` straight after adding frames, and a scheduled
    function runs the same check every ten minutes; each frame is announced once.
  - **Announcements** — Admin → Frames → *Send a notification*, for anything
    else (a promotion, a holiday closing). Catalogue admins only; the function
    verifies the sender's Firebase ID token.

  - **Payment-due reminders** — every day at 09:00 Yangon time, a shop's own
    devices are reminded 3 days and 1 day before a voucher is due, on the day,
    the day after, and weekly while it stays unpaid; a sales rep's devices get
    one collections summary for their shops. A device is linked to the account
    it was signed in with (verified ID token), and unlinked on sign-out. The
    job reads vouchers with a Google service-account key the owner uploads in
    Admin → Credit → *Payment reminders* (a "Cloud Datastore Viewer" key is all
    it needs; it is kept in Netlify Blobs, never in the repo). A
    `FIREBASE_SERVICE_ACCOUNT` environment variable works too.

  People switch it on from the account page (person icon) or the one-time
  prompt. On Netlify this uses functions in `netlify/functions/push-*`,
  subscriptions and the VAPID key pair in Netlify Blobs (store `push` — the
  private key is generated there and never leaves it). The only setting is the
  Firebase project id, read from `FIREBASE_PROJECT_ID` or `VITE_FIREBASE_PROJECT_ID`
  in the site's environment variables.
