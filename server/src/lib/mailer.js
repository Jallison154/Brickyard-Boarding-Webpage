import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { getSettings } from '../db.js';
import { escapeHtml } from './util.js';

let transport = null;
if (config.smtp.host) {
  transport = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });
}

export const mailEnabled = () => Boolean(transport);

/**
 * Notify the kennel about something new (booking request / message).
 * Never throws: a mail failure must not break the customer's submission.
 */
export async function notifyStaff(subject, fields, replyTo) {
  const to = getSettings().notify_email;
  if (!transport || !to) return false;
  const rows = Object.entries(fields)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `<tr><th align="left" style="padding:4px 12px 4px 0;vertical-align:top">${escapeHtml(k)}</th><td style="padding:4px 0;white-space:pre-wrap">${escapeHtml(v)}</td></tr>`)
    .join('');
  const text = Object.entries(fields).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n');
  try {
    await transport.sendMail({
      from: config.smtp.from,
      to,
      replyTo: replyTo || undefined,
      subject,
      text,
      html: `<div style="font-family:system-ui,sans-serif"><h2 style="margin:0 0 12px">${escapeHtml(subject)}</h2><table>${rows}</table><p style="margin-top:16px;color:#666">Open the admin panel to respond.</p></div>`,
    });
    return true;
  } catch (err) {
    console.error('[mail] failed to send notification:', err.message);
    return false;
  }
}
