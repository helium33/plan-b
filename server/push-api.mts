import type { PushStore } from './push-core.mts';

export type PushContext = {
  store: PushStore;
  project: { projectId: string } | null;
  envKey?: string;
};

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}
