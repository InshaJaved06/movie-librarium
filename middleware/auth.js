import jwt from "jsonwebtoken";
import User from "../models/User.js";

export const COOKIE = "ml_token";
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export const cookieOptions = () => ({
  httpOnly: true, // JavaScript in the browser cannot read the token (protects against XSS theft)
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  maxAge: WEEK_MS,
  path: "/",
});

// `v` (tokenVersion) lets a password change or reset invalidate every older login.
export const signToken = (user) =>
  jwt.sign({ sub: String(user._id), v: user.tokenVersion ?? 0 }, process.env.JWT_SECRET, { expiresIn: "7d" });

/** The logged-in user document, or null (no cookie, bad/expired token, old version, deleted or suspended). */
export async function loadUser(req) {
  const token = req.cookies?.[COOKIE];
  if (!token) return null;
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return null;
  }
  const user = await User.findById(payload.sub).catch(() => null);
  if (!user || user.suspended || (user.tokenVersion ?? 0) !== (payload.v ?? 0)) return null;
  return user;
}

export async function requireAuth(req, res, next) {
  const user = await loadUser(req);
  if (!user) return res.status(401).json({ error: "Please log in." });
  req.user = user;
  req.userId = String(user._id);
  next();
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== "admin") return res.status(403).json({ error: "Admins only." });
  next();
}

/** Like requireAuth but lets guests through (req.user stays undefined). */
export async function optionalAuth(req, res, next) {
  const user = await loadUser(req);
  if (user) {
    req.user = user;
    req.userId = String(user._id);
  }
  next();
}
