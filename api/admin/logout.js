import { adminJson, adminLogout, getAdminSession } from '../../server/vercel-admin-auth.js';

export default {
  fetch(request) {
    if (request.method !== 'POST') return adminJson({ error: 'Method not allowed.' }, 405, { Allow: 'POST' });
    if (!getAdminSession(request)) return adminJson({ error: 'Sign in required.' }, 401);
    return adminLogout(request);
  },
};
