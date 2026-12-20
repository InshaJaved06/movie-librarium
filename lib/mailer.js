import nodemailer from "nodemailer";

/*
  Sends email. Configure SMTP in server/.env (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM).
  Without SMTP_HOST nothing is sent: the message is printed in the server console instead,
  which is enough to try "forgot password" locally.
*/
export const outbox = []; // filled only when NODE_ENV=test, so tests can read the reset link

let transport;
function getTransport() {
  if (!process.env.SMTP_HOST) return null;
  transport ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  return transport;
}

export async function sendMail({ to, subject, text }) {
  if (process.env.NODE_ENV === "test") {
    outbox.push({ to, subject, text });
    return;
  }
  const t = getTransport();
  if (!t) {
    console.log(`\n--- EMAIL (SMTP not configured, printed here instead) ---\nTo: ${to}\nSubject: ${subject}\n\n${text}\n---\n`);
    return;
  }
  await t.sendMail({ from: process.env.MAIL_FROM || "Movie Librarium <no-reply@movie-librarium.local>", to, subject, text });
}
