import { Router } from "express";
import Review from "../models/Review.js";
import { optionalAuth, requireAuth } from "../middleware/auth.js";
import { movieIdParam } from "../lib/movie.js";

const router = Router();

const toDto = (r, meId) => ({
  id: String(r._id),
  movieId: r.movieId,
  rating: r.rating,
  text: r.text ?? "",
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  author: { id: String(r.user?._id ?? r.user), name: r.user?.name ?? "Former member" },
  mine: !!meId && String(r.user?._id ?? r.user) === meId,
});

// GET /api/reviews/mine -> everything I have reviewed (for the profile page)
router.get("/mine", requireAuth, async (req, res) => {
  const items = await Review.find({ user: req.userId }).sort({ updatedAt: -1 }).lean();
  res.json({
    items: items.map((r) => ({
      id: String(r._id),
      movieId: r.movieId,
      title: r.movieTitle,
      poster_path: r.poster_path ?? null,
      rating: r.rating,
      text: r.text ?? "",
      hidden: !!r.hidden,
      updatedAt: r.updatedAt,
    })),
  });
});

// GET /api/reviews/movie/:movieId -> community summary + visible reviews (public)
router.get("/movie/:movieId", optionalAuth, async (req, res) => {
  const movieId = movieIdParam(req.params.movieId);
  if (!movieId) return res.status(400).json({ error: "Invalid movie id." });

  const [ratings, reviews, mine] = await Promise.all([
    Review.find({ movieId, hidden: false }).select("rating").lean(),
    Review.find({ movieId, hidden: false }).sort({ createdAt: -1 }).limit(50).populate("user", "name").lean(),
    req.userId ? Review.findOne({ user: req.userId, movieId }).lean() : null,
  ]);

  const count = ratings.length;
  const average = count ? ratings.reduce((s, r) => s + r.rating, 0) / count : 0;
  res.json({
    summary: { count, average: Math.round(average * 10) / 10 },
    reviews: reviews.map((r) => toDto(r, req.userId)),
    mine: mine ? { id: String(mine._id), rating: mine.rating, text: mine.text ?? "", hidden: !!mine.hidden } : null,
  });
});

// PUT /api/reviews/movie/:movieId  { rating: 1-5, text?, title?, poster_path? }  -> create or update my review
router.put("/movie/:movieId", requireAuth, async (req, res) => {
  const movieId = movieIdParam(req.params.movieId);
  if (!movieId) return res.status(400).json({ error: "Invalid movie id." });

  const b = req.body ?? {};
  const rating = Number(b.rating);
  const text = typeof b.text === "string" ? b.text.trim() : "";
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ error: "Choose a rating from 1 to 5 stars." });
  }
  if (text.length > 2000) return res.status(400).json({ error: "Reviews can be at most 2000 characters." });

  const review = await Review.findOneAndUpdate(
    { user: req.userId, movieId },
    {
      $set: {
        rating,
        text,
        movieTitle: typeof b.title === "string" ? b.title.trim().slice(0, 300) : "",
        poster_path: typeof b.poster_path === "string" ? b.poster_path.slice(0, 200) : null,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true },
  ).lean();
  res.json({ review: { id: String(review._id), rating: review.rating, text: review.text, hidden: !!review.hidden } });
});

// DELETE /api/reviews/movie/:movieId -> delete my review
router.delete("/movie/:movieId", requireAuth, async (req, res) => {
  const movieId = movieIdParam(req.params.movieId);
  if (!movieId) return res.status(400).json({ error: "Invalid movie id." });
  await Review.deleteOne({ user: req.userId, movieId });
  res.status(204).end();
});

export default router;
