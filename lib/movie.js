// Shared helpers for routes that store a small snapshot of a TMDB movie.

/** Validate a movie snapshot from a request body. Returns a clean object, or null if invalid. */
export function parseMovie(b = {}) {
  const id = Number(b.id);
  const title = typeof b.title === "string" ? b.title.trim().slice(0, 300) : "";
  if (!Number.isInteger(id) || id <= 0 || !title) return null;
  const rating = Number(b.vote_average);
  return {
    movieId: id,
    title,
    poster_path: typeof b.poster_path === "string" ? b.poster_path.slice(0, 200) : null,
    vote_average: Number.isFinite(rating) ? Math.min(10, Math.max(0, rating)) : 0,
    release_date: typeof b.release_date === "string" ? b.release_date.slice(0, 10) : "",
  };
}

/** The shape the React app expects for a movie. */
export const movieDto = (i) => ({
  id: i.movieId,
  title: i.title,
  poster_path: i.poster_path ?? null,
  vote_average: i.vote_average ?? 0,
  release_date: i.release_date ?? "",
});

export const movieIdParam = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

export const isObjectId = (v) => typeof v === "string" && /^[a-f\d]{24}$/i.test(v);
