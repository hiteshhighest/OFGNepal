import { put } from '@vercel/blob';
import { randomUUID } from 'node:crypto';
import { adminJson, getAdminSession, requestHasSameOrigin } from '../../server/vercel-admin-auth.js';

const maxImageBytes = 3 * 1024 * 1024;
const formats = {
  'image/jpeg': { extension: 'jpg', signature: (bytes) => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
  'image/png': { extension: 'png', signature: (bytes) => bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/webp': { extension: 'webp', signature: (bytes) => bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' },
  'image/gif': { extension: 'gif', signature: (bytes) => bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6)) },
};

export default {
  async fetch(request) {
    if (!getAdminSession(request)) return adminJson({ error: 'Sign in required.' }, 401);
    if (request.method !== 'POST') return adminJson({ error: 'Method not allowed.' }, 405, { Allow: 'POST' });
    if (!requestHasSameOrigin(request)) return adminJson({ error: 'Request origin was not accepted.' }, 403);
    let body;
    try {
      body = await request.json();
    } catch {
      return adminJson({ error: 'Choose a valid image.' }, 400);
    }
    const match = typeof body?.dataUrl === 'string' && body.dataUrl.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!match || match[2].length > Math.ceil(maxImageBytes / 3) * 4) return adminJson({ error: 'Choose a JPG, PNG, WEBP or GIF image up to 3 MB.' }, 400);
    const format = formats[match[1]];
    const bytes = Buffer.from(match[2], 'base64');
    if (!bytes.length || bytes.length > maxImageBytes || !format.signature(bytes)) return adminJson({ error: 'The image format or size is not valid.' }, 400);
    try {
      const blob = await put(`images/${randomUUID()}.${format.extension}`, bytes, {
        access: 'public',
        contentType: match[1],
        addRandomSuffix: false,
      });
      return adminJson({ image: blob.url });
    } catch {
      return adminJson({ error: 'Image storage is temporarily unavailable.' }, 503);
    }
  },
};
