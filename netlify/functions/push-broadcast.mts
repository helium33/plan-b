import type { Config } from '@netlify/functions';
import handle from '../../server/push-broadcast.mts';
import { pushContext } from '../lib/store.mts';

export default (request: Request) => handle(request, pushContext());
export const config: Config = { path: '/api/push/broadcast', method: 'POST' };
