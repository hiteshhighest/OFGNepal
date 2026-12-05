import { readStoredContent } from '../server/vercel-content-storage.js';

export default {
  async fetch(request) {
    if (request.method !== 'GET') return Response.json({ error: 'Method not allowed.' }, { status: 405, headers: { Allow: 'GET' } });
    try {
      return Response.json((await readStoredContent()) || {}, { headers: { 'Cache-Control': 'no-store' } });
    } catch {
      return Response.json({ error: 'Public content is temporarily unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
  },
};
