import { get, put } from '@vercel/blob';
import defaultContent from '../shared/content.js';

const pathname = 'ofgnepal/site-content.json';

function token() {
  const value = process.env.BLOB_READ_WRITE_TOKEN;
  if (!value) throw new Error('Content storage is not configured.');
  return value;
}

export async function readStoredContent() {
  const blob = await get(pathname, { access: 'public', token: token(), useCache: false });
  if (!blob) return defaultContent;
  return new Response(blob.stream).json();
}

export async function writeStoredContent(content) {
  await put(pathname, JSON.stringify(content), {
    access: 'public',
    token: token(),
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/json',
    cacheControlMaxAge: 60,
  });
}
