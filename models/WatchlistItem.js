import mongoose from "mongoose";

// One document per (user, movie). A small snapshot of the movie is stored so the
// My List page can render without calling TMDB for every item.
const watchlistItemSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  movieId: { type: Number, required: true },
  title: { type: String, required: true, maxlength: 300 },
  poster_path: { type: String, default: null, maxlength: 200 },
  vote_average: { type: Number, default: 0, min: 0, max: 10 },
  release_date: { type: String, default: "", maxlength: 10 },
  watched: { type: Boolean, default: false },
  addedAt: { type: Date, default: Date.now },
});

// a user can have each movie only once
watchlistItemSchema.index({ user: 1, movieId: 1 }, { unique: true });

export default mongoose.model("WatchlistItem", watchlistItemSchema);
