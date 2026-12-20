import { Router } from "express";
import Favorite from "../models/Favorite.js";
import { requireAuth } from "../middleware/auth.js";
import { movieDto, movieIdParam, parseMovie } from "../lib/movie.js";

const router = Router();
router.use(requireAuth);

const toDto = (i) => ({ ...movieDto(i), addedAt: i.addedAt });

// GET /api/favorites -> newest first
router.get("/", async (req, res) => {
  const items = await Favorite.find({ user: req.userId }).sort({ addedAt: -1 }).lean();
  res.json({ items: items.map(toDto) });
});

// POST /api/favorites -> add (safe to call twice)
router.post("/", async (req, res) => {
  const movie = parseMovie(req.body);
  if (!movie) return res.status(400).json({ error: "A movie needs a numeric id and a title." });

  const item = await Favorite.findOneAndUpdate(
    { user: req.userId, movieId: movie.movieId },
    { $setOnInsert: { ...movie, addedAt: new Date() } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();
  res.status(201).json({ item: toDto(item) });
});

// DELETE /api/favorites/:movieId
router.delete("/:movieId", async (req, res) => {
  const id = movieIdParam(req.params.movieId);
  if (!id) return res.status(400).json({ error: "Invalid movie id." });
  await Favorite.deleteOne({ user: req.userId, movieId: id });
  res.status(204).end();
});

export default router;
