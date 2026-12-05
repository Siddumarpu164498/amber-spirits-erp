import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from './env.js';

/** apps/api root, independent of the process working directory (works from src/ and dist/). */
export const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Root for locally stored files (dev image storage and private import uploads). */
export const uploadsDir = path.resolve(apiRoot, env.UPLOADS_DIR);
export const privateUploadsDir = path.join(uploadsDir, 'private');
