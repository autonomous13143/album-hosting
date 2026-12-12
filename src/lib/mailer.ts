import nodemailer from 'nodemailer';

export type MailProvider = 'resend' | 'smtp' | 'none';

export function getConfiguredMailProvider(): MailProvider {
  if (process.env.RESEND_API_KEY?.trim()) return 'resend';
  if (process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim()) {
    return 'smtp';
  }
  return 'none';
}

export async function sendOtpEmail(toEmail: string, code: string, purpose: 'login' | 'register'): Promise<{ sent: boolean; provider: MailProvider; error?: string }> {
  const provider = getConfiguredMailProvider();
  const from = process.env.MAIL_FROM?.trim() || process.env.SMTP_USER?.trim() || 'no-reply@albumhosting.local';
  const actionLabel = purpose === 'register' ? 'Verify your email' : 'Sign in';
  const subject = `${code} is your Album Hosting verification code`;
  const text = `${actionLabel} on Album Hosting using this 6-digit code: ${code}\n\nThis code expires in 10 minutes. If you did not request it, you can safely ignore this email.`;
  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:460px;margin:0 auto;padding:24px;background:#0d0f17;color:#f4f4f5;border-radius:16px;border:1px solid #27272a;">
      <h2 style="margin:0 0 8px;font-size:18px;color:#ffffff;">${actionLabel}</h2>
      <p style="margin:0 0 18px;font-size:13px;color:#a1a1aa;">Enter this 6-digit code on Album Hosting. It expires in 10 minutes.</p>
      <div style="font-size:28px;font-weight:800;letter-spacing:6px;text-align:center;padding:14px 18px;border-radius:12px;background:#18181b;color:#f472b6;border:1px solid #3f3f46;">
        ${code}
      </div>
      <p style="margin:18px 0 0;font-size:11px;color:#71717a;">If you didn't request this code, you can ignore this email.</p>
    </div>
  `;

  if (provider === 'resend') {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: [toEmail], subject, text, html }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => 'Resend API error');
      return { sent: false, provider, error: errText };
    }
    return { sent: true, provider };
  }

  if (provider === 'smtp') {
    const port = parseInt(process.env.SMTP_PORT || '587', 10) || 587;
    const secure = process.env.SMTP_SECURE === 'true' || port === 465;
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST!.trim(),
      port,
      secure,
      auth: {
        user: process.env.SMTP_USER!.trim(),
        pass: process.env.SMTP_PASS!.trim(),
      },
    });
    await transporter.sendMail({ from, to: toEmail, subject, text, html });
    return { sent: true, provider };
  }

  return { sent: false, provider: 'none', error: 'No SMTP or RESEND_API_KEY configured.' };
}
