import nodemailer from 'nodemailer';
import { env, isProduction } from '../config/env.js';

const transporter = env.SMTP_HOST
  ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
      // Fail fast instead of hanging when the host blocks outbound SMTP or the server is down.
      connectionTimeout: 15_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    })
  : null;

export const isMailConfigured = () => transporter !== null;

/** Logs once at start-up whether e-mail can be sent, so a bad SMTP setup shows in the server logs. */
export async function checkMailConnection() {
  if (!transporter) {
    console.warn('[mail] SMTP is not configured — password reset e-mails will not be sent.');
    return;
  }
  try {
    await transporter.verify();
    console.info(`[mail] SMTP ready (${env.SMTP_HOST}).`);
  } catch (error) {
    console.error('[mail] SMTP connection failed — password reset e-mails will not be delivered:', error instanceof Error ? error.message : error);
  }
}

export async function sendPasswordResetEmail(to: string, name: string, resetUrl: string, expiresInMinutes: number) {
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
    text: `Hello ${name},\n\nUse the link below to reset your password. It expires in ${expiresInMinutes} minutes.\n\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
    html: `<p>Hello ${escapeHtml(name)},</p>
           <p>Use the button below to reset your password. The link expires in ${expiresInMinutes} minutes.</p>
           <p><a href="${resetUrl}" style="background:#7f1d3a;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Reset password</a></p>
           <p>If you did not request this, you can ignore this email.</p>`,
  });
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}
