import { Router } from "express";
import Favorite from "../models/Favorite.js";
import Review from "../models/Review.js";
import WatchlistItem from "../models/WatchlistItem.js";
import RecentView from "../models/RecentView.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

/*
  GET /api/recommendations
  The server only works out WHAT the user likes from their own data (it never calls TMDB):
    seeds   - movies they loved, most important first (the browser asks TMDB for "movies like these")
    genres  - their chosen favorite genres
    exclude - movies to leave out (already favorited, on the watchlist, reviewed, or disliked)
*/
router.get("/", requireAuth, async (req, res) => {
  const user = req.userId;
  const [favorites, reviews, watchlist, recent] = await Promise.all([
    Favorite.find({ user }).select("movieId title").lean(),
    Review.find({ user }).select("movieId movieTitle rating").lean(),
    WatchlistItem.find({ user }).select("movieId title watched").lean(),
    RecentView.find({ user }).sort({ viewedAt: -1 }).limit(10).select("movieId title").lean(),
  ]);

  const score = new Map(); // movieId -> { title, weight }
  const bump = (id, title, w) => {
    const cur = score.get(id) || { id, title: title || "", weight: 0 };
    cur.weight += w;
    score.set(id, cur);
  };
  favorites.forEach((f) => bump(f.movieId, f.title, 3));
  reviews.forEach((r) => {
    if (r.rating >= 4) bump(r.movieId, r.movieTitle, r.rating === 5 ? 3 : 2);
  });
  watchlist.forEach((w) => w.watched && bump(w.movieId, w.title, 2));
  recent.forEach((r) => bump(r.movieId, r.title, 1));

  const disliked = new Set(reviews.filter((r) => r.rating <= 2).map((r) => r.movieId));
  const seeds = [...score.values()]
    .filter((s) => !disliked.has(s.id))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 6);

  const exclude = new Set([
    ...favorites.map((f) => f.movieId),
    ...watchlist.map((w) => w.movieId),
    ...reviews.map((r) => r.movieId),
    ...disliked,
  ]);

  res.json({ seeds, genres: req.user.favoriteGenres ?? [], exclude: [...exclude] });
});

export default router;
