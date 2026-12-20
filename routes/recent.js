import { Router } from "express";
import RecentView from "../models/RecentView.js";
import { requireAuth } from "../middleware/auth.js";
import { movieDto, movieIdParam, parseMovie } from "../lib/movie.js";

const router = Router();
router.use(requireAuth);

const KEEP = 30; // per user; older views are dropped
const toDto = (i) => ({ ...movieDto(i), viewedAt: i.viewedAt });

// GET /api/recent -> most recently viewed first
router.get("/", async (req, res) => {
  const items = await RecentView.find({ user: req.userId }).sort({ viewedAt: -1 }).limit(KEEP).lean();
  res.json({ items: items.map(toDto) });
});

// POST /api/recent -> record a view (opening the same movie again just moves it to the front)
router.post("/", async (req, res) => {
  const movie = parseMovie(req.body);
  if (!movie) return res.status(400).json({ error: "A movie needs a numeric id and a title." });

  await RecentView.findOneAndUpdate(
    { user: req.userId, movieId: movie.movieId },
    { $set: { ...movie, viewedAt: new Date() } },
    { upsert: true, setDefaultsOnInsert: true },
  );

  // keep only the newest KEEP entries
  const old = await RecentView.find({ user: req.userId }).sort({ viewedAt: -1 }).skip(KEEP).select("_id").lean();
  if (old.length) await RecentView.deleteMany({ _id: { $in: old.map((o) => o._id) } });

  res.status(204).end();
});

// DELETE /api/recent -> clear history
router.delete("/", async (req, res) => {
  await RecentView.deleteMany({ user: req.userId });
  res.status(204).end();
});

// DELETE /api/recent/:movieId -> forget one movie
router.delete("/:movieId", async (req, res) => {
  const id = movieIdParam(req.params.movieId);
  if (!id) return res.status(400).json({ error: "Invalid movie id." });
  await RecentView.deleteOne({ user: req.userId, movieId: id });
  res.status(204).end();
});

export default router;
