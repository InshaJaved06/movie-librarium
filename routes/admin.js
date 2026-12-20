import { Router } from "express";
import User from "../models/User.js";
import Review from "../models/Review.js";
import Favorite from "../models/Favorite.js";
import RecentView from "../models/RecentView.js";
import WatchlistItem from "../models/WatchlistItem.js";
import CuratedMovie from "../models/CuratedMovie.js";
import { requireAdmin, requireAuth } from "../middleware/auth.js";
import { isObjectId, movieDto, movieIdParam, parseMovie } from "../lib/movie.js";

const router = Router();
router.use(requireAuth, requireAdmin);

const PAGE = 20;
const page = (req) => Math.max(1, parseInt(req.query.page, 10) || 1);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const userDto = (u) => ({
  id: String(u._id),
  name: u.name,
  email: u.email,
  role: u.role ?? "user",
  suspended: !!u.suspended,
  createdAt: u.createdAt,
  lastLoginAt: u.lastLoginAt ?? null,
});

// ---- overview ---------------------------------------------------------------

router.get("/stats", async (req, res) => {
  const [users, admins, suspended, reviews, hiddenReviews, favorites, watchlist, featured, hidden, newestUsers, latestReviews, topMovies] =
    await Promise.all([
      User.countDocuments(),
      User.countDocuments({ role: "admin" }),
      User.countDocuments({ suspended: true }),
      Review.countDocuments(),
      Review.countDocuments({ hidden: true }),
      Favorite.countDocuments(),
      WatchlistItem.countDocuments(),
      CuratedMovie.countDocuments({ kind: "featured" }),
      CuratedMovie.countDocuments({ kind: "hidden" }),
      User.find().sort({ createdAt: -1 }).limit(5).lean(),
      Review.find().sort({ createdAt: -1 }).limit(5).populate("user", "name").lean(),
      Review.aggregate([
        { $group: { _id: "$movieId", title: { $last: "$movieTitle" }, count: { $sum: 1 }, average: { $avg: "$rating" } } },
        { $sort: { count: -1, average: -1 } },
        { $limit: 5 },
      ]),
    ]);

  res.json({
    totals: { users, admins, suspended, reviews, hiddenReviews, favorites, watchlist, featured, hidden },
    newestUsers: newestUsers.map(userDto),
    latestReviews: latestReviews.map((r) => ({
      id: String(r._id),
      movieId: r.movieId,
      title: r.movieTitle,
      rating: r.rating,
      author: r.user?.name ?? "Former member",
      createdAt: r.createdAt,
    })),
    topMovies: topMovies.map((m) => ({ movieId: m._id, title: m.title, count: m.count, average: Math.round(m.average * 10) / 10 })),
  });
});

// ---- users ------------------------------------------------------------------

// GET /api/admin/users?q=&page=
router.get("/users", async (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
  const filter = q ? { $or: [{ name: new RegExp(escapeRe(q), "i") }, { email: new RegExp(escapeRe(q), "i") }] } : {};
  const p = page(req);
  const [total, users] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter).sort({ createdAt: -1 }).skip((p - 1) * PAGE).limit(PAGE).lean(),
  ]);
  res.json({ users: users.map(userDto), total, page: p, pages: Math.max(1, Math.ceil(total / PAGE)) });
});

// PATCH /api/admin/users/:id  { role?: "user"|"admin", suspended?: boolean }
router.patch("/users/:id", async (req, res) => {
  const { id } = req.params;
  if (!isObjectId(id)) return res.status(400).json({ error: "Invalid user id." });
  if (id === req.userId) return res.status(400).json({ error: "You can't change your own role or suspend yourself." });

  const user = await User.findById(id);
  if (!user) return res.status(404).json({ error: "User not found." });

  const { role, suspended } = req.body ?? {};
  if (role !== undefined) {
    if (role !== "user" && role !== "admin") return res.status(400).json({ error: "Role must be user or admin." });
    user.role = role;
  }
  if (suspended !== undefined) {
    if (typeof suspended !== "boolean") return res.status(400).json({ error: "suspended must be true or false." });
    user.suspended = suspended;
  }
  await user.save();
  res.json({ user: userDto(user) });
});

// DELETE /api/admin/users/:id -> removes the account and everything it owns
router.delete("/users/:id", async (req, res) => {
  const { id } = req.params;
  if (!isObjectId(id)) return res.status(400).json({ error: "Invalid user id." });
  if (id === req.userId) return res.status(400).json({ error: "You can't delete your own account here." });

  const user = await User.findById(id);
  if (!user) return res.status(404).json({ error: "User not found." });

  await Promise.all([
    Review.deleteMany({ user: id }),
    Favorite.deleteMany({ user: id }),
    RecentView.deleteMany({ user: id }),
    WatchlistItem.deleteMany({ user: id }),
    user.deleteOne(),
  ]);
  res.status(204).end();
});

// ---- review moderation --------------------------------------------------------

// GET /api/admin/reviews?hidden=true|false&page=
router.get("/reviews", async (req, res) => {
  const filter = {};
  if (req.query.hidden === "true") filter.hidden = true;
  if (req.query.hidden === "false") filter.hidden = false;
  const p = page(req);
  const [total, reviews] = await Promise.all([
    Review.countDocuments(filter),
    Review.find(filter).sort({ createdAt: -1 }).skip((p - 1) * PAGE).limit(PAGE).populate("user", "name email").lean(),
  ]);
  res.json({
    reviews: reviews.map((r) => ({
      id: String(r._id),
      movieId: r.movieId,
      title: r.movieTitle,
      rating: r.rating,
      text: r.text ?? "",
      hidden: !!r.hidden,
      createdAt: r.createdAt,
      author: r.user ? { id: String(r.user._id), name: r.user.name, email: r.user.email } : null,
    })),
    total,
    page: p,
    pages: Math.max(1, Math.ceil(total / PAGE)),
  });
});

// PATCH /api/admin/reviews/:id  { hidden: boolean }
router.patch("/reviews/:id", async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: "Invalid review id." });
  if (typeof req.body?.hidden !== "boolean") return res.status(400).json({ error: "hidden must be true or false." });
  const r = await Review.findByIdAndUpdate(req.params.id, { $set: { hidden: req.body.hidden } }, { new: true }).lean();
  if (!r) return res.status(404).json({ error: "Review not found." });
  res.json({ review: { id: String(r._id), hidden: r.hidden } });
});

router.delete("/reviews/:id", async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: "Invalid review id." });
  await Review.deleteOne({ _id: req.params.id });
  res.status(204).end();
});

// ---- content management (featured / hidden movies) ----------------------------

router.get("/content", async (req, res) => {
  const items = await CuratedMovie.find().sort({ createdAt: -1 }).lean();
  res.json({ items: items.map((i) => ({ ...movieDto(i), kind: i.kind, note: i.note, createdAt: i.createdAt })) });
});

// PUT /api/admin/content/:movieId  { kind: "featured"|"hidden", title, poster_path, vote_average, release_date, note? }
router.put("/content/:movieId", async (req, res) => {
  const movieId = movieIdParam(req.params.movieId);
  const movie = parseMovie({ ...req.body, id: movieId });
  const kind = req.body?.kind;
  if (!movie) return res.status(400).json({ error: "A movie needs a numeric id and a title." });
  if (kind !== "featured" && kind !== "hidden") return res.status(400).json({ error: "kind must be featured or hidden." });
  const note = typeof req.body?.note === "string" ? req.body.note.trim().slice(0, 200) : "";

  const item = await CuratedMovie.findOneAndUpdate(
    { movieId },
    { $set: { ...movie, kind, note, addedBy: req.userId } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();
  res.json({ item: { ...movieDto(item), kind: item.kind, note: item.note, createdAt: item.createdAt } });
});

router.delete("/content/:movieId", async (req, res) => {
  const movieId = movieIdParam(req.params.movieId);
  if (!movieId) return res.status(400).json({ error: "Invalid movie id." });
  await CuratedMovie.deleteOne({ movieId });
  res.status(204).end();
});

export default router;
