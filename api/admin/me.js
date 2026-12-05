import { adminJson, getAdminSession } from '../../server/vercel-admin-auth.js';

export default {
  fetch(request) {
    if (request.method !== 'GET') return adminJson({ error: 'Method not allowed.' }, 405, { Allow: 'GET' });
    const authenticated = getAdminSession(request);
    return adminJson({ authenticated }, authenticated ? 200 : 401);
  },
};
