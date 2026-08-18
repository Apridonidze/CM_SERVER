import nodemailer from "nodemailer";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export async function sendEmail(message: EmailMessage): Promise<void> {
  const from = process.env.EMAIL_FROM?.trim() || "no-reply@sourcematch.local";
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT);
  const user = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASSWORD?.trim();
  const secure = String(process.env.SMTP_SECURE ?? "").toLowerCase() === "true";

  if (!host || !Number.isFinite(port) || port <= 0) {
    console.log(`[email] To: ${message.to}\nSubject: ${message.subject}\n\n${message.text}`);
    return;
  }

  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: user && password ? { user, pass: password } : undefined,
  });

  await transport.sendMail({ from, to: message.to, subject: message.subject, text: message.text, html: message.html });
}
