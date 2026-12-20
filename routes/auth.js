import { Router } from "express";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import rateLimit from "express-rate-limit";
import User from "../models/User.js";
import { COOKIE, cookieOptions, loadUser, requireAuth, signToken } from "../middleware/auth.js";
import { sendMail } from "../lib/mailer.js";

const router = Router();
const ROUNDS = process.env.NODE_ENV === "test" ? 4 : 12;
// compared against when the email is unknown, so response time doesn't reveal which emails exist
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", ROUNDS);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESET_MINUTES = 60;

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
  message: { error: "Too many attempts. Please try again in a few minutes." },
});

const publicUser = (u) => ({
  id: String(u._id),
  name: u.name,
  email: u.email,
  role: u.role ?? "user",
  bio: u.bio ?? "",
  favoriteGenres: u.favoriteGenres ?? [],
  createdAt: u.createdAt,
});
const str = (v) => (typeof v === "string" ? v : ""); // blocks NoSQL-injection objects like {"$gt": ""}
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

// bcrypt only uses the first 72 bytes, so longer passwords are rejected instead of silently cut
const passwordProblem = (pw) =>
  pw.length < 8 || Buffer.byteLength(pw) > 72 ? "Password must be 8 to 72 characters." : null;

// The account whose email equals ADMIN_EMAIL (server/.env) is made an admin automatically.
async function maybePromote(user) {
  const admin = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  if (admin && user.email === admin && user.role !== "admin") {
    user.role = "admin";
    await user.save();
  }
}

const setSession = (res, user) => res.cookie(COOKIE, signToken(user), cookieOptions());
const clearSession = (res) => res.clearCookie(COOKIE, { ...cookieOptions(), maxAge: undefined });

router.post("/signup", limiter, async (req, res) => {
  const name = str(req.body?.name).trim();
  const email = str(req.body?.email).trim().toLowerCase();
  const password = str(req.body?.password);

  if (name.length < 2 || name.length > 60) return res.status(400).json({ error: "Enter your name (2 to 60 characters)." });
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "Enter a valid email address." });
  const pwProblem = passwordProblem(password);
  if (pwProblem) return res.status(400).json({ error: pwProblem });

  if (await User.exists({ email })) {
    return res.status(409).json({ error: "An account with this email already exists." });
  }

  try {
    const user = await User.create({ name, email, passwordHash: await bcrypt.hash(password, ROUNDS), lastLoginAt: new Date() });
    await maybePromote(user);
    setSession(res, user);
    res.status(201).json({ user: publicUser(user) });
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ error: "An account with this email already exists." });
    throw err;
  }
});

router.post("/login", limiter, async (req, res) => {
  const email = str(req.body?.email).trim().toLowerCase();
  const password = str(req.body?.password);

  const user = email ? await User.findOne({ email }) : null;
  const ok = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) return res.status(401).json({ error: "Incorrect email or password." });
  if (user.suspended) return res.status(403).json({ error: "This account has been suspended." });

  user.lastLoginAt = new Date();
  await user.save();
  await maybePromote(user);
  setSession(res, user);
  res.json({ user: publicUser(user) });
});

router.post("/logout", (req, res) => {
  clearSession(res);
  res.status(204).end();
});

// Who am I? Used by the React app on page load. Always 200 so a logged-out visit isn't an "error".
router.get("/me", async (req, res) => {
  const user = await loadUser(req);
  if (!user) {
    if (req.cookies?.[COOKIE]) clearSession(res);
    return res.json({ user: null });
  }
  res.json({ user: publicUser(user) });
});

// ---- profile ----------------------------------------------------------------

// PATCH /api/auth/profile  { name?, bio?, favoriteGenres? }
router.patch("/profile", requireAuth, async (req, res) => {
  const b = req.body ?? {};
  const user = req.user;

  if (b.name !== undefined) {
    const name = str(b.name).trim();
    if (name.length < 2 || name.length > 60) return res.status(400).json({ error: "Enter your name (2 to 60 characters)." });
    user.name = name;
  }
  if (b.bio !== undefined) {
    const bio = str(b.bio).trim();
    if (bio.length > 300) return res.status(400).json({ error: "Bio can be at most 300 characters." });
    user.bio = bio;
  }
  if (b.favoriteGenres !== undefined) {
    const g = Array.isArray(b.favoriteGenres) ? b.favoriteGenres.map(Number) : null;
    if (!g || g.length > 5 || g.some((n) => !Number.isInteger(n) || n <= 0)) {
      return res.status(400).json({ error: "Pick up to 5 favorite genres." });
    }
    user.favoriteGenres = [...new Set(g)];
  }
  await user.save();
  res.json({ user: publicUser(user) });
});

// POST /api/auth/change-password  { currentPassword, newPassword }
router.post("/change-password", limiter, requireAuth, async (req, res) => {
  const current = str(req.body?.currentPassword);
  const next = str(req.body?.newPassword);

  if (!(await bcrypt.compare(current, req.user.passwordHash))) {
    return res.status(400).json({ error: "Your current password is incorrect." });
  }
  const problem = passwordProblem(next);
  if (problem) return res.status(400).json({ error: problem });
  if (next === current) return res.status(400).json({ error: "Choose a password you haven't used just now." });

  req.user.passwordHash = await bcrypt.hash(next, ROUNDS);
  req.user.tokenVersion += 1; // signs out every other device
  await req.user.save();
  setSession(res, req.user); // ...but keep this one logged in
  res.json({ ok: true });
});

// ---- forgot / reset password -------------------------------------------------

// POST /api/auth/forgot-password  { email }
// Always answers the same way, so it can't be used to find out which emails have accounts.
router.post("/forgot-password", limiter, async (req, res) => {
  const email = str(req.body?.email).trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "Enter a valid email address." });

  const user = await User.findOne({ email });
  if (user && !user.suspended) {
    const token = crypto.randomBytes(32).toString("hex");
    user.resetTokenHash = sha256(token);
    user.resetTokenExpires = new Date(Date.now() + RESET_MINUTES * 60 * 1000);
    await user.save();

    const base = (process.env.APP_URL || process.env.CLIENT_ORIGIN || "http://localhost:5173").replace(/\/$/, "");
    const link = `${base}/reset-password?token=${token}`;
    try {
      await sendMail({
        to: user.email,
        subject: "Reset your Movie Librarium password",
        text: `Hi ${user.name.split(" ")[0]},\n\nUse this link to choose a new password (valid for ${RESET_MINUTES} minutes):\n${link}\n\nIf you didn't ask for this, you can ignore this email.`,
      });
    } catch (err) {
      console.error("Could not send reset email:", err.message);
    }
  }
  res.json({ message: "If an account exists for that email, a reset link is on its way." });
});

// POST /api/auth/reset-password  { token, password }
router.post("/reset-password", limiter, async (req, res) => {
  const token = str(req.body?.token);
  const password = str(req.body?.password);
  const problem = passwordProblem(password);
  if (problem) return res.status(400).json({ error: problem });
  if (!/^[a-f0-9]{64}$/.test(token)) return res.status(400).json({ error: "This reset link is invalid or has expired." });

  const user = await User.findOne({ resetTokenHash: sha256(token), resetTokenExpires: { $gt: new Date() } });
  if (!user) return res.status(400).json({ error: "This reset link is invalid or has expired." });

  user.passwordHash = await bcrypt.hash(password, ROUNDS);
  user.resetTokenHash = null; // one use only
  user.resetTokenExpires = null;
  user.tokenVersion += 1; // sign out everywhere
  await user.save();
  clearSession(res);
  res.json({ ok: true });
});

export default router;
