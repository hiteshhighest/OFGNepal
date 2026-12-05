import { adminJson, getAdminSession, requestHasSameOrigin } from '../../server/vercel-admin-auth.js';
import { readStoredContent, writeStoredContent } from '../../server/vercel-content-storage.js';

function validContent(value) {
  if (!value || !Array.isArray(value.programs) || !Array.isArray(value.gallery) || !Array.isArray(value.team)) return false;
  for (const key of ['programs', 'gallery', 'team']) {
    if (value[key].length > 100 || value[key].some((entry) => {
      if (!entry || typeof entry.title !== 'string' || entry.title.length > 160 || typeof entry.description !== 'string' || entry.description.length > 5000 || typeof entry.image !== 'string' || entry.image.length > 2048) return true;
      return ['date', 'role'].some((field) => entry[field] !== undefined && (typeof entry[field] !== 'string' || entry[field].length > 120));
    })) return false;
  }
  return true;
}

export default {
  async fetch(request) {
    if (!getAdminSession(request)) return adminJson({ error: 'Sign in required.' }, 401);
    if (request.method === 'GET') {
      try {
        return adminJson((await readStoredContent()) || {});
      } catch {
        return adminJson({ error: 'Content storage is temporarily unavailable.' }, 503);
      }
    }
    if (request.method !== 'PUT') return adminJson({ error: 'Method not allowed.' }, 405, { Allow: 'GET, PUT' });
    if (!requestHasSameOrigin(request)) return adminJson({ error: 'Request origin was not accepted.' }, 403);
    let content;
    try {
      content = await request.json();
    } catch {
      return adminJson({ error: 'Content format was not accepted.' }, 400);
    }
    if (!validContent(content)) return adminJson({ error: 'Content format was not accepted.' }, 400);
    try {
      await writeStoredContent(content);
      return adminJson({ ok: true });
    } catch {
      return adminJson({ error: 'Content could not be saved. Please try again.' }, 503);
    }
  },
};
