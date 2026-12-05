import multer from 'multer';
import { AppError } from '../lib/errors.js';
import { ALLOWED_DOCUMENT_TYPES, ALLOWED_IMAGE_TYPES } from '../services/storage.service.js';

const reject = (message: string) => new AppError(400, message, 'UPLOAD_ERROR');

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (ALLOWED_IMAGE_TYPES.includes(file.mimetype)) callback(null, true);
    else callback(reject('Only JPG, PNG, WEBP or GIF images are allowed'));
  },
});

export const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (ALLOWED_DOCUMENT_TYPES.includes(file.mimetype)) callback(null, true);
    else callback(reject('Only images and PDF files are allowed'));
  },
});

const SPREADSHEET_TYPES = [
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/octet-stream',
];

export const spreadsheetUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const extensionOk = /\.(xlsx|xls)$/i.test(file.originalname);
    if (extensionOk && SPREADSHEET_TYPES.includes(file.mimetype)) callback(null, true);
    else callback(reject('Upload an Excel file (.xlsx or .xls)'));
  },
});
