#!/usr/bin/env node
/**
 * File storage e2e (files live in PostgreSQL, table stored_files).
 *
 *   node tests/e2e/file-storage.e2e.mjs ../../ops/users.local.json
 *
 * Signs in as the first super_admin in the users file and checks, against a running API:
 *  1. product image upload → public URL returns the exact bytes; replace + delete clean up the old file,
 *  2. avatar upload → served publicly; delete removes it,
 *  3. private document upload → downloadable only through the documents API, never via the public URL.
 * Everything the test creates is removed again (the product's original image is restored).
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const API = (process.env.E2E_API_BASE_URL ?? `http://localhost:${process.env.PORT ?? 4000}/api`).replace(/\/$/, '');
const ORIGIN = API.replace(/\/api$/, '');
const usersFile = process.env.E2E_USERS_FILE ?? process.argv[2];
if (!usersFile) {
  console.error('Pass the users provisioning JSON (or set E2E_USERS_FILE).');
  process.exit(2);
}
const { users } = JSON.parse(await readFile(path.resolve(usersFile), 'utf8'));
const admin = users.find((u) => u.role === 'super_admin');
if (!admin) {
  console.error('The users file needs a super_admin entry.');
  process.exit(2);
}

// Smallest valid PNGs (1×1), two different colours so replacements are distinguishable.
const PNG_A = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a3e2b2a10000000049454e44ae426082', 'hex');
const PNG_B = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6360f8cff01f0004ff02fe3e9a6ab50000000049454e44ae426082', 'hex');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${label}${ok || !detail ? '' : ` — ${detail}`}`);
};

let cookie = '';
const headers = (extra = {}) => ({ 'X-Requested-With': 'XMLHttpRequest', ...(cookie ? { Cookie: cookie } : {}), ...extra });
async function json(method, url, body) {
  const res = await fetch(`${API}${url}`, {
    method,
    headers: headers(body ? { 'Content-Type': 'application/json' } : {}),
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})), res };
}
async function upload(url, field, buffer, filename, type, extra = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries(extra)) form.append(k, v);
  form.append(field, new Blob([buffer], { type }), filename);
  const res = await fetch(`${API}${url}`, { method: 'POST', headers: headers(), body: form });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
async function fetchBytes(url, withCookie = false) {
  const res = await fetch(url.startsWith('http') ? url : `${ORIGIN}${url}`, { headers: withCookie ? headers() : {} });
  return { status: res.status, type: res.headers.get('content-type'), bytes: Buffer.from(await res.arrayBuffer()) };
}

const login = await json('POST', '/auth/login', { identifier: admin.username, password: admin.password, portal: 'super_admin' });
cookie = login.res.headers.get('set-cookie')?.split(';')[0] ?? '';
check(login.status === 200, `signed in as ${admin.username}`, `status ${login.status}`);
if (login.status !== 200) process.exit(1);

// 1. Product image ------------------------------------------------------------------
console.log('\nProduct image');
const products = await json('GET', '/products?pageSize=1');
const product = products.body?.data?.[0];
if (!product) {
  check(false, 'needs at least one product');
} else {
  const original = (await json('GET', `/products/${product.id}`)).body?.data?.image_url ?? null;
  const up1 = await upload(`/products/${product.id}/image`, 'image', PNG_A, 'a.png', 'image/png');
  const url1 = up1.body?.data?.image_url;
  check(up1.status === 200 && url1?.startsWith('/api/files/public/products/'), 'upload stores image', `status ${up1.status}`);
  const got1 = await fetchBytes(url1);
  check(got1.status === 200 && got1.bytes.equals(PNG_A) && got1.type === 'image/png', 'public URL returns identical bytes');

  const up2 = await upload(`/products/${product.id}/image`, 'image', PNG_B, 'b.png', 'image/png');
  const url2 = up2.body?.data?.image_url;
  check((await fetchBytes(url2)).bytes.equals(PNG_B), 'replacement served');
  check((await fetchBytes(url1)).status === 404, 'replaced image removed');

  const del = await json('DELETE', `/products/${product.id}/image`);
  check(del.status === 200 && (await fetchBytes(url2)).status === 404, 'delete removes image');
  if (original) await json('PATCH', `/products/${product.id}`, { image_url: original }).catch(() => undefined);
}

// 2. Avatar --------------------------------------------------------------------------
console.log('\nAvatar');
const av = await upload('/auth/avatar', 'avatar', PNG_A, 'me.png', 'image/png');
const avatarUrl = av.body?.data?.avatarUrl ?? av.body?.data?.avatar_url ?? av.body?.data?.user?.avatarUrl;
check(av.status === 200 && typeof avatarUrl === 'string', 'upload avatar', `status ${av.status}`);
if (avatarUrl) check((await fetchBytes(avatarUrl)).bytes.equals(PNG_A), 'avatar served publicly');
const avDel = await json('DELETE', '/auth/avatar');
check(avDel.status === 200 && (!avatarUrl || (await fetchBytes(avatarUrl)).status === 404), 'avatar delete removes file');

// 3. Private document -------------------------------------------------------------------
console.log('\nPrivate document');
const vehicles = await json('GET', '/vehicles?pageSize=1');
const vehicle = vehicles.body?.data?.[0];
if (!vehicle) {
  check(false, 'needs at least one vehicle to attach a document to');
} else {
  const doc = await upload('/documents', 'file', PDF, 'test.pdf', 'application/pdf', { entity_type: 'vehicle', entity_id: vehicle.id, doc_type: 'other' });
  const docId = doc.body?.data?.id;
  check(doc.status === 201 && docId, 'upload private document', `status ${doc.status} ${JSON.stringify(doc.body).slice(0, 120)}`);
  if (docId) {
    const dl = await fetchBytes(`/api/documents/${docId}/download`, true);
    check(dl.status === 200 && dl.bytes.equals(PDF), 'download through documents API (signed in)');
    const anon = await fetchBytes(`/api/documents/${docId}/download`, false);
    check(anon.status === 401, 'download refused without sign-in', `got ${anon.status}`);
    const filePath = doc.body?.data?.file_path;
    if (filePath) check((await fetchBytes(`/api/files/public/${filePath}`)).status === 404, 'not reachable via public URL');
    const del = await json('DELETE', `/documents/${docId}`);
    check(del.status === 200 || del.status === 204, 'document deleted', `status ${del.status}`);
  }
}

await json('POST', '/auth/logout');
console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll file storage checks passed');
process.exit(failures ? 1 : 0);
