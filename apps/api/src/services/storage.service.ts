import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env, isProduction } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { uploadsDir } from '../config/paths.js';

let client: SupabaseClient | null = null;

const supabaseConfigured = () => !!env.SUPABASE_URL && !!env.SUPABASE_SERVICE_ROLE_KEY;

/** In development without Supabase credentials, files are kept on local disk instead. */
const LOCAL_ROOT = uploadsDir;
export const usesLocalStorage = () => !supabaseConfigured() && !isProduction;

function storageClient() {
  if (!supabaseConfigured()) {
    throw new AppError(503, 'File storage is not configured on the server', 'STORAGE_NOT_CONFIGURED');
  }
  client ??= createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const DOCUMENT_EXTENSIONS: Record<string, string> = {
  ...IMAGE_EXTENSIONS,
  'application/pdf': 'pdf',
};

export const ALLOWED_IMAGE_TYPES = Object.keys(IMAGE_EXTENSIONS);
export const ALLOWED_DOCUMENT_TYPES = Object.keys(DOCUMENT_EXTENSIONS);

interface UploadFile {
  buffer: Buffer;
  mimetype: string;
}

async function putObject(objectPath: string, file: UploadFile) {
  if (usesLocalStorage()) {
    const target = path.join(LOCAL_ROOT, objectPath);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, file.buffer);
    return;
  }
  const storage = storageClient().storage.from(env.SUPABASE_STORAGE_BUCKET);
  const { error } = await storage.upload(objectPath, file.buffer, { contentType: file.mimetype, upsert: false });
  if (error) throw new AppError(502, `Upload failed: ${error.message}`, 'STORAGE_ERROR');
}

/** Uploads a publicly viewable image (product photos, avatars) and returns its URL. */
export async function uploadImage(folder: string, file: UploadFile) {
  const extension = IMAGE_EXTENSIONS[file.mimetype];
  if (!extension) throw new AppError(400, 'Unsupported image type', 'UPLOAD_ERROR');
  const objectPath = `${folder}/${randomUUID()}.${extension}`;
  await putObject(objectPath, file);
  const url = usesLocalStorage()
    ? `/api/files/public/${objectPath}`
    : storageClient().storage.from(env.SUPABASE_STORAGE_BUCKET).getPublicUrl(objectPath).data.publicUrl;
  return { path: objectPath, url };
}

/** Uploads a private document (invoice, cheque image, receipt). Access goes through the documents API. */
export async function uploadDocument(folder: string, file: UploadFile) {
  const extension = DOCUMENT_EXTENSIONS[file.mimetype];
  if (!extension) throw new AppError(400, 'Only images and PDF files can be uploaded', 'UPLOAD_ERROR');
  const objectPath = `private/${folder}/${randomUUID()}.${extension}`;
  await putObject(objectPath, file);
  return { path: objectPath };
}

/** Keeps the original spreadsheet of an Excel import for audit. */
export async function uploadSpreadsheet(folder: string, file: UploadFile & { originalname: string }) {
  const extension = /\.xls$/i.test(file.originalname) ? 'xls' : 'xlsx';
  const objectPath = `private/${folder}/${randomUUID()}.${extension}`;
  await putObject(objectPath, file);
  return { path: objectPath };
}

/** Returns either a short-lived signed URL or the file bytes (local storage). */
export async function readDocument(objectPath: string): Promise<{ url: string } | { buffer: Buffer }> {
  if (usesLocalStorage()) {
    const target = path.join(LOCAL_ROOT, objectPath);
    if (!target.startsWith(LOCAL_ROOT)) throw new AppError(400, 'Invalid file path', 'BAD_REQUEST');
    return { buffer: await readFile(target) };
  }
  const { data, error } = await storageClient().storage.from(env.SUPABASE_STORAGE_BUCKET).createSignedUrl(objectPath, 300);
  if (error || !data) throw new AppError(502, 'Could not open the file', 'STORAGE_ERROR');
  return { url: data.signedUrl };
}

export async function readLocalPublicFile(objectPath: string) {
  const target = path.resolve(LOCAL_ROOT, objectPath);
  if (!target.startsWith(LOCAL_ROOT) || objectPath.startsWith('private/')) {
    throw new AppError(404, 'File not found', 'NOT_FOUND');
  }
  return readFile(target);
}

export async function removeObject(objectPath: string) {
  if (usesLocalStorage()) {
    await unlink(path.join(LOCAL_ROOT, objectPath)).catch(() => undefined);
    return;
  }
  if (!supabaseConfigured()) return;
  await storageClient().storage.from(env.SUPABASE_STORAGE_BUCKET).remove([objectPath]);
}

/** Best-effort removal of a previously uploaded public image given its URL. */
export async function removeImageByUrl(url: string | null) {
  if (!url) return;
  const localPrefix = '/api/files/public/';
  if (url.startsWith(localPrefix)) {
    await removeObject(url.slice(localPrefix.length));
    return;
  }
  if (!supabaseConfigured()) return;
  const marker = `/storage/v1/object/public/${env.SUPABASE_STORAGE_BUCKET}/`;
  const index = url.indexOf(marker);
  if (index === -1) return;
  await storageClient().storage.from(env.SUPABASE_STORAGE_BUCKET).remove([url.slice(index + marker.length)]);
}
