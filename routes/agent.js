import { Router } from "express";
import rateLimit from "express-rate-limit";
import { optionalAuth } from "../middleware/auth.js";
import Favorite from "../models/Favorite.js";
import WatchlistItem from "../models/WatchlistItem.js";
import Review from "../models/Review.js";
import CuratedMovie from "../models/CuratedMovie.js";
import { runAgent, AgentError, GENRES } from "../lib/agent.js";

const router = Router();

const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 15,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
  message: { error: "The librarian needs a short breather. Please try again in a minute." },
});

const GENRE_BY_ID = Object.fromEntries(Object.entries(GENRES).filter(([k]) => k !== "science fiction").map(([k, v]) => [v, k]));

/** What this visitor likes, read from their own data. Guests get { signedIn: false }. */
const tasteFor = (user) => async () => {
  if (!user) return { signedIn: false };
  const [favs, list, loved] = await Promise.all([
    Favorite.find({ user: user._id }).sort({ addedAt: -1 }).limit(15).select("title").lean(),
    WatchlistItem.find({ user: user._id }).sort({ addedAt: -1 }).limit(15).select("title watched").lean(),
    Review.find({ user: user._id, rating: { $gte: 4 } }).sort({ updatedAt: -1 }).limit(15).select("movieTitle").lean(),
  ]);
  return {
    signedIn: true,
    favorites: favs.map((f) => f.title),
    watchlist: list.filter((w) => !w.watched).map((w) => w.title),
    watched: list.filter((w) => w.watched).map((w) => w.title),
    highly_rated: loved.map((r) => r.movieTitle).filter(Boolean),
    favorite_genres: (user.favoriteGenres || []).map((id) => GENRE_BY_ID[id]).filter(Boolean),
  };
};

// POST /api/agent/chat   body: { messages: [{ role: "user" | "assistant", text }] }
router.post("/chat", limiter, optionalAuth, async (req, res) => {
  const raw = Array.isArray(req.body?.messages) ? req.body.messages.slice(-12) : [];
  const messages = raw
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.text === "string" && m.text.trim())
    .map((m) => ({ role: m.role, text: m.text.trim().slice(0, 1500) }));
  while (messages.length && messages[0].role !== "user") messages.shift();
  if (!messages.length || messages[messages.length - 1].role !== "user") {
    return res.status(400).json({ error: "Please type a message." });
  }

  try {
    const hidden = await CuratedMovie.find({ kind: "hidden" }).select("movieId").lean();
    const result = await runAgent({
      messages,
      userName: req.user?.name,
      taste: tasteFor(req.user),
      hiddenIds: hidden.map((h) => h.movieId),
    });
    res.json(result);
  } catch (e) {
    if (e instanceof AgentError) return res.status(503).json({ error: e.message });
    console.error("Agent route error:", e);
    res.status(500).json({ error: "The librarian tripped over a shelf. Please try again." });
  }
});

export default router;
