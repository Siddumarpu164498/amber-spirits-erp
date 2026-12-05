import nodemailer from 'nodemailer';
import { env, isProduction } from '../config/env.js';

const transporter = env.SMTP_HOST
  ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    })
  : null;

export const isMailConfigured = () => transporter !== null;

export async function sendPasswordResetEmail(to: string, name: string, resetUrl: string) {
  if (!transporter) {
    if (!isProduction) {
      console.info(`\n[mail:dev] SMTP not configured. Password reset link for ${to}:\n${resetUrl}\n`);
    } else {
      console.warn(`[mail] SMTP not configured; password reset email for ${to} was not sent.`);
    }
    return;
  }

  await transporter.sendMail({
    from: env.SMTP_FROM,
    to,
    subject: 'Reset your Amber Spirits password',
    text: `Hello ${name},\n\nUse the link below to reset your password. It expires in 30 minutes.\n\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
    html: `<p>Hello ${escapeHtml(name)},</p>
           <p>Use the button below to reset your password. The link expires in 30 minutes.</p>
           <p><a href="${resetUrl}" style="background:#7f1d3a;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Reset password</a></p>
           <p>If you did not request this, you can ignore this email.</p>`,
  });
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
