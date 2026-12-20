import { Router } from "express";
import WatchlistItem from "../models/WatchlistItem.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();
router.use(requireAuth);

const toDto = (i) => ({
  id: i.movieId,
  title: i.title,
  poster_path: i.poster_path ?? null,
  vote_average: i.vote_average ?? 0,
  release_date: i.release_date ?? "",
  watched: !!i.watched,
  addedAt: i.addedAt,
});

const movieIdOf = (req) => {
  const n = Number(req.params.movieId);
  return Number.isInteger(n) && n > 0 ? n : null;
};

// GET /api/watchlist  -> the logged-in user's list, newest first
router.get("/", async (req, res) => {
  const items = await WatchlistItem.find({ user: req.userId }).sort({ addedAt: -1 }).lean();
  res.json({ items: items.map(toDto) });
});

// POST /api/watchlist  -> add a movie (safe to call twice: it will not duplicate)
router.post("/", async (req, res) => {
  const b = req.body ?? {};
  const id = Number(b.id);
  const title = typeof b.title === "string" ? b.title.trim().slice(0, 300) : "";
  const poster = typeof b.poster_path === "string" ? b.poster_path.slice(0, 200) : null;
  const rating = Number(b.vote_average);
  const date = typeof b.release_date === "string" ? b.release_date.slice(0, 10) : "";

  if (!Number.isInteger(id) || id <= 0 || !title) {
    return res.status(400).json({ error: "A movie needs a numeric id and a title." });
  }

  const item = await WatchlistItem.findOneAndUpdate(
    { user: req.userId, movieId: id },
    {
      $setOnInsert: {
        title,
        poster_path: poster,
        vote_average: Number.isFinite(rating) ? Math.min(10, Math.max(0, rating)) : 0,
        release_date: date,
        watched: false,
        addedAt: new Date(),
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();

  res.status(201).json({ item: toDto(item) });
});

// PATCH /api/watchlist/:movieId  { watched: true|false }
router.patch("/:movieId", async (req, res) => {
  const id = movieIdOf(req);
  if (!id) return res.status(400).json({ error: "Invalid movie id." });
  if (typeof req.body?.watched !== "boolean") return res.status(400).json({ error: "watched must be true or false." });

  const item = await WatchlistItem.findOneAndUpdate(
    { user: req.userId, movieId: id },
    { $set: { watched: req.body.watched } },
    { new: true },
  ).lean();
  if (!item) return res.status(404).json({ error: "That movie is not on your list." });
  res.json({ item: toDto(item) });
});

// DELETE /api/watchlist/:movieId
router.delete("/:movieId", async (req, res) => {
  const id = movieIdOf(req);
  if (!id) return res.status(400).json({ error: "Invalid movie id." });
  await WatchlistItem.deleteOne({ user: req.userId, movieId: id });
  res.status(204).end();
});

export default router;
