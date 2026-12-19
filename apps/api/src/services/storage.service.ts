import { randomUUID } from 'node:crypto';
import { query, queryOne } from '../db/pool.js';
import { AppError } from '../lib/errors.js';

/**
 * File storage backed by PostgreSQL (table `stored_files`, migration 018).
 *
 * - Public images (products, website, avatars) are served at `/api/files/public/<objectPath>`.
 * - Private files (documents, Excel import originals) live under `private/…` and are only
 *   readable through permission-checked routes such as the documents API.
 *
 * Keeping files in the database means one backup covers data and files, and there is no
 * external storage service or extra credential to manage.
 */

export const PUBLIC_FILE_URL_PREFIX = '/api/files/public/';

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

const SPREADSHEET_MIME: Record<string, string> = {
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export const ALLOWED_IMAGE_TYPES = Object.keys(IMAGE_EXTENSIONS);
export const ALLOWED_DOCUMENT_TYPES = Object.keys(DOCUMENT_EXTENSIONS);

interface UploadFile {
  buffer: Buffer;
  mimetype: string;
}

export interface StoredFile {
  buffer: Buffer;
  mimeType: string;
}

const isPrivatePath = (objectPath: string) => objectPath.startsWith('private/');

/** Object paths are generated server-side; reject anything that could escape a folder. */
function assertSafePath(objectPath: string) {
  if (!objectPath || objectPath.includes('..') || objectPath.startsWith('/') || objectPath.includes('\\')) {
    throw new AppError(400, 'Invalid file path', 'BAD_REQUEST');
  }
}

/** Leading bytes of each accepted type: the browser-sent Content-Type alone is not trusted. */
const SIGNATURES: Record<string, (b: Buffer) => boolean> = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/gif': (b) => b.subarray(0, 6).toString('latin1') === 'GIF87a' || b.subarray(0, 6).toString('latin1') === 'GIF89a',
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
};

function assertContentMatches(file: UploadFile) {
  const check = SIGNATURES[file.mimetype];
  if (check && !check(file.buffer)) {
    throw new AppError(400, 'The file content does not match its type. Upload a real image or PDF.', 'UPLOAD_ERROR');
  }
}

async function putObject(objectPath: string, file: UploadFile, mimeType = file.mimetype) {
  assertSafePath(objectPath);
  assertContentMatches(file);
  await query(
    `insert into stored_files (object_path, mime_type, size_bytes, is_public, content)
     values ($1, $2, $3, $4, $5)`,
    [objectPath, mimeType, file.buffer.length, !isPrivatePath(objectPath), file.buffer],
  );
}

/** Uploads a publicly viewable image (product photos, avatars, website images) and returns its URL. */
export async function uploadImage(folder: string, file: UploadFile) {
  const extension = IMAGE_EXTENSIONS[file.mimetype];
  if (!extension) throw new AppError(400, 'Unsupported image type', 'UPLOAD_ERROR');
  const objectPath = `${folder}/${randomUUID()}.${extension}`;
  await putObject(objectPath, file);
  return { path: objectPath, url: `${PUBLIC_FILE_URL_PREFIX}${objectPath}` };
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
  await putObject(objectPath, file, SPREADSHEET_MIME[extension]);
  return { path: objectPath };
}

async function readObject(objectPath: string): Promise<StoredFile | null> {
  assertSafePath(objectPath);
  const row = await queryOne<{ content: Buffer | Uint8Array; mime_type: string }>(
    `select content, mime_type from stored_files where object_path = $1`,
    [objectPath],
  );
  if (!row) return null;
  return { buffer: Buffer.from(row.content), mimeType: row.mime_type };
}

/** Reads a private document. Callers must have already checked the user's permission. */
export async function readDocument(objectPath: string): Promise<StoredFile> {
  const file = await readObject(objectPath);
  if (!file) throw new AppError(404, 'File not found', 'NOT_FOUND');
  return file;
}

/** Reads a public file for `/api/files/public/*`. Private files are never returned here. */
export async function readPublicFile(objectPath: string): Promise<StoredFile | null> {
  if (isPrivatePath(objectPath)) return null;
  const file = await readObject(objectPath).catch(() => null);
  return file;
}

export async function removeObject(objectPath: string) {
  await query(`delete from stored_files where object_path = $1`, [objectPath]);
}

/** Best-effort removal of a previously uploaded public image given its URL. */
export async function removeImageByUrl(url: string | null) {
  if (!url?.startsWith(PUBLIC_FILE_URL_PREFIX)) return;
  await removeObject(url.slice(PUBLIC_FILE_URL_PREFIX.length));
}
