# Plan B Credit အော်ဒါကို Admin စစ်ပြီးမှ POS ဘောက်ချာဖြတ်ရန်

Website က `sneaker-c6766`၊ POS က `form-data-get` ကို ဆက်သုံးပါ။ Website ရဲ့ Firebase Build variables နဲ့ project ID မပြောင်းပါနဲ့။ Firestore Rules နှစ်ခုကို အပြန်အလှန် မကူးပါနဲ့။ ဒီလုပ်ငန်းအတွက် POS ကို Netlify မှာ ပြန်တင်ဖို့ မလိုပါ။ Firebase Functions နဲ့ Blaze plan လည်း မလိုပါ။ Firestore နဲ့ Cloudflare သုံးစွဲမှုက လက်ရှိ quota ထဲမှာ အကျုံးဝင်ပါတယ်။

## ၁။ စာရင်းဖတ်ပြီး ကြိုကြည့်ရန်

1. [Google Cloud ရဲ့ POS Service Accounts](https://console.cloud.google.com/iam-admin/serviceaccounts?project=form-data-get) ကို ဖွင့်ပါ။ အပေါ်က project ဟာ **form-data-get** ဖြစ်ကြောင်း စစ်ပါ။
2. **Create service account** ကို နှိပ်ပါ။ နာမည်ကို `plan-b-credit` ပေးပါ။ **Create and continue** နှိပ်ပြီး **Cloud Datastore Viewer** ကို ရွေးပါ။ **Done** နှိပ်ပါ။ ဒီအကောင့်က POS database ကို ဖတ်နိုင်ပါမယ်။ Owner၊ Editor နဲ့ Firebase Admin ကို မရွေးပါနဲ့။
3. အကောင့်သစ်ကို နှိပ်ပြီး **Keys → Add key → Create new key → JSON → Create** နှိပ်ပါ။ ဖိုင်ကို ကိုယ်ပိုင်စက်မှာပဲ သိမ်းပါ။ ဒီဖိုင်၊ စာသားနဲ့ screenshot ကို chat၊ GitHub၊ email မှာ မပို့ပါနဲ့။
4. Cloudflare မှာ **Workers & Pages → plan-b → Settings → Variables and Secrets → Add** ကို ဖွင့်ပါ။ Production ရဲ့ **Runtime** မှာ ထည့်ပါ။ **Build variables** မှာ မထည့်ပါနဲ့။

| Type | Name | Value |
|---|---|---|
| Secret | `POS_SERVICE_ACCOUNT` | ဒေါင်းထားတဲ့ JSON ဖိုင်ကို ဖွင့်ပြီး ပထမဆုံး { ကနေ နောက်ဆုံး } အထိ အကုန်ကူးထည့်ပါ။ |
| Text | `POS_CREDIT_MODE` | `preview` |

5. **Deploy** နှိပ်ပါ။ ဖတ်ခွင့်စစ်ပြီးရင် သော့ဖိုင်ကို လုံခြုံတဲ့နေရာမှာ သိမ်းထားပါ။ သော့ပေါက်ကြားခဲ့ရင် Google Cloud မှာ အဲဒီ key ကို ပယ်ဖျက်ပြီး အစားထိုးပါ။
6. [Website Admin Orders](https://plan-b.helium33hl.workers.dev/admin/orders) ကို ဆိုင်ပိုင်ရှင်အကောင့်နဲ့ ဝင်ပါ။ Credit အော်ဒါကို ဖွင့်ပြီး [POS ဆိုင်စာရင်း](https://plan-b-vision-pos.netlify.app/shops) ထဲက ဆိုင်ကုဒ်ကို ထည့်ပါ။ ဥပမာ `SH-ABCDE` ဖြစ်ပါတယ်။ **ဆိုင်၊ ပစ္စည်းနှင့် ဈေးနှုန်း စစ်မည်** ကို နှိပ်ပါ။ ကြိုကြည့်တဲ့အခါ POS ဘောက်ချာ၊ Stock နဲ့ ဆိုင်အကြွေး လုံးဝမပြောင်းပါ။

## ၂။ တကယ်ဘောက်ချာဖြတ်ဖို့ အဆင်သင့်ဖြစ်မှ

- POS project ပိုင်ရှင်က [IAM Roles](https://console.cloud.google.com/iam-admin/roles?project=form-data-get) မှာ Custom role တစ်ခုလုပ်ပြီး အောက်က permissions ကိုသာ ထည့်ပါ။ [IAM](https://console.cloud.google.com/iam-admin/iam?project=form-data-get) မှာ အထက်က `plan-b-credit` service account ရဲ့ Viewer role အစား အဲဒီ role ကို ပေးပါ။ ဤခွင့်ပြုချက်တွေဟာ Firestore database အဆင့်ဖြစ်ပြီး server က Firestore Rules ကို ကျော်ပြီး လုပ်ဆောင်နိုင်ပါတယ်။ အကောင့်ကို ဒီ Worker တစ်ခုအတွက်ပဲ သုံးပါ။

```text
datastore.databases.get
datastore.entities.get
datastore.entities.list
datastore.entities.create
datastore.entities.update
```

- Cloudflare Production မှာ `POS_CREDIT_MODE` ကို `approve` လို့ ပြောင်းပြီး Deploy လုပ်မှ အတည်ပြုခလုတ် ပေါ်ပါမယ်။ ခလုတ်ပိတ်ချင်ရင် `preview` ပြန်ထားပြီး စာရင်းရေးခွင့်ကိုလည်း ပြန်ဖြုတ်ပါ။ Mode ပြောင်းတာနဲ့ အော်ဒါဟောင်းတွေ အလိုအလျောက် ဘောက်ချာမဖြတ်ပါ။
- [POS Vouchers](https://plan-b-vision-pos.netlify.app/vouchers) မှာ ဆိုင်နာမည်နဲ့ ရှာပြီး ရက်စွဲ၊ မော်ဒယ်၊ အရေအတွက်နဲ့ ငွေပမာဏ တိုက်စစ်ပါ။ ဒီစာမျက်နှာက နောက်ဆုံး ရက် ၉၀ ကို ပြပါတယ်။ လက်ဖြင့်ဖြတ်ပြီးသား အော်ဒါကို ထပ်မဖြတ်ပါနဲ့။ အရင်လက်ဖြင့်ဖြတ်ထားတဲ့ ဘောက်ချာတွေကို စနစ်က အလိုအလျောက် မချိတ်ပါ။
- ဆိုင်ကုဒ်၊ ဆိုင်နာမည်နဲ့ ဖုန်းနံပါတ်ကို Customer နဲ့ တိုက်စစ်ပါ။ Website မော်ဒယ်၊ အရောင်ကုဒ်နဲ့ POS ပုံမှန်ဈေး တူရပါမယ်။ လျှော့ဈေး သီးသန့်ရှိရင် မအတည်ပြုခင် ဈေးနှုန်းကို စစ်ပါ။ အရင်အကြွေးကျန်တာ၊ ဆိုင်ပိတ်ထားတာ၊ သတ်မှတ်ပမာဏကျော်တာ၊ ရောင်းနိုင်တဲ့ Stock မလုံလောက်တာတွေရှိရင် အတည်ပြုလို့မရပါ။
- အချက်အလက်တွေမှန်ပြီး ဘောက်ချာ မဖြတ်ရသေးမှ အမှန်ခြစ်ပြီး **အတည်ပြုပြီး POS ဘောက်ချာဖြတ်မည်** ကို နှိပ်ပါ။ POS မှာ `VN-WEB-PBW-…` ဘောက်ချာတစ်ခု ထွက်ပြီး LOC-MAIN က ကိုင်း Stock လျော့ပါမယ်။ ဆိုင်အကြွေးစာရင်း တက်ပါမယ်။ ဘူးနဲ့အဝတ်ကို ထုပ်ပိုးချိန်မှာ သီးသန့် စာရင်းသွင်းရပါမယ်။ ဤအော်ဒါအတွက်သာ မြန်မာစံတော်ချိန်အရ အတည်ပြုရက်မှ ၇ ရက် သတ်မှတ်ပါမယ်။ ဆိုင်ရဲ့ မူလသတ်မှတ်ချက် မပြောင်းပါ။
- အင်တာနက်ပြတ်ရင် **ပြန်စစ်ရန်** ကို အရင်နှိပ်ပါ။ အော်ဒါတူကို Worker က ဘောက်ချာနှစ်ခါ မဖြတ်ပါ။ **ဖုန်းဆက်ပြီးပါပြီ** က ဖုန်းဆက်ပြီးကြောင်းပဲ မှတ်ပါတယ်။
- Customer က Website **အော်ဒါမှတ်တမ်း** ထဲမှာ အဲဒီဘောက်ချာရဲ့ ချေပြီးငွေ၊ လက်ကျန်နဲ့ ပေးချေရမည့်နေ့ကို ပြန်ကြည့်နိုင်ပါတယ်။ ဖွင့်ချိန်နဲ့ app ကို ပြန်ဝင်ချိန်မှာ စစ်ပါတယ်။ မှတ်တမ်းဖွင့်ထားရင် ပထမ ၅ မိနစ်မှာ တစ်မိနစ်တစ်ခါ စစ်ပြီး နောက်ထပ် စစ်ချင်ရင် **ချေပြီးငွေနှင့် လက်ကျန် ပြန်စစ်ရန်** ကို နှိပ်ပါ။
