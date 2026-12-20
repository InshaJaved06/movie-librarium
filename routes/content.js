import { Router } from "express";
import CuratedMovie from "../models/CuratedMovie.js";
import { movieDto } from "../lib/movie.js";

const router = Router();

// GET /api/content -> public: what admins decided. Featured movies for a staff shelf, and ids to hide everywhere.
router.get("/", async (req, res) => {
  const items = await CuratedMovie.find().sort({ createdAt: -1 }).lean();
  res.json({
    featured: items.filter((i) => i.kind === "featured").map((i) => ({ ...movieDto(i), note: i.note })),
    hiddenIds: items.filter((i) => i.kind === "hidden").map((i) => i.movieId),
  });
});

export default router;
