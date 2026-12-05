import { adminLogin, adminJson } from '../../server/vercel-admin-auth.js';

export default {
  fetch(request) {
    if (request.method !== 'POST') return adminJson({ error: 'Method not allowed.' }, 405, { Allow: 'POST' });
    return adminLogin(request);
  },
};
