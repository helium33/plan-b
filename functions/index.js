const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { defineSecret, defineString } = require('firebase-functions/params');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
initializeApp();

const mailKey = defineSecret('RESEND_API_KEY');
const from = defineString('ORDER_EMAIL_FROM');
const telegram = defineSecret('ORDER_TELEGRAM_TOKEN');
const chat = defineString('ORDER_TELEGRAM_CHAT_ID', { default: '' });
const viber = defineSecret('ORDER_VIBER_TOKEN');
const receiver = defineString('ORDER_VIBER_RECEIVER', { default: '' });
const { notice } = require('./notice');

async function post(url, headers, body) {
  const response = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('Notification HTTP ' + response.status);
  return response.json();
}

// Independent triggers allow email to run before the messaging bots are connected.
// Persist per-channel receipts outside the buyer-writable namespace.
function alert(channel, secret, send) {
  return onDocumentCreated({
    document: 'webOrders/{id}', retry: true, secrets: [secret], maxInstances: 3,
  }, async event => {
    const order = event.data.data();
    const id = event.params.id;
    const sent = getFirestore().collection('orderAlertReceipts').doc(id + '-' + channel);
    if ((await sent.get()).exists) return;
    const message = notice(id, order);
    try {
      await send(message, id);
    } catch {
      // Never log provider URLs, tokens, or the voucher.
      throw new Error(channel + ' delivery failed');
    }
    await sent.set({ deliveredAt: FieldValue.serverTimestamp() });
  });
}

exports.orderEmail = alert('email', mailKey, async (text, id) => {
  await post('https://api.resend.com/emails', {
    Authorization: 'Bearer ' + mailKey.value(), 'Idempotency-Key': 'plan-b-' + id,
  }, {
    from: from.value(), to: ['kyawwinhtun564@gmail.com'],
    subject: 'Plan B · အော်ဒါအသစ် လက်ခံရရှိပါပြီ · ' + id, text,
  });
});

exports.orderTelegram = alert('telegram', telegram, async text => {
  if (!/^-?[0-9]+$/.test(chat.value())) throw new Error('Private chat ID required');
  const result = await post('https://api.telegram.org/bot' + telegram.value() + '/sendMessage', {}, {
    chat_id: chat.value(), text, protect_content: true,
  });
  if (!result.ok) throw new Error('Telegram rejected message');
});

exports.orderViber = alert('viber', viber, async text => {
  if (!receiver.value()) throw new Error('Subscriber required');
  const result = await post('https://chatapi.viber.com/pa/send_message',
    { 'X-Viber-Auth-Token': viber.value() },
    { receiver: receiver.value(), sender: { name: 'Plan B Vision' }, type: 'text', text });
  if (result.status !== 0) throw new Error('Viber rejected message');
});
