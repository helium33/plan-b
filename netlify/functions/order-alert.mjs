import { getStore } from '@netlify/blobs';
import { deliver } from '../../server/order-alert.mjs';

export { deliver };

export default async request => {
  try {
    return await deliver(request, process.env, fetch, getStore('order-alerts'));
  } catch {
    return new Response(null, { status: 503 });
  }
};

export const config = {
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip'] },
};
