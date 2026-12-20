import mongoose from "mongoose";

// Admin-managed content. A movie is either "featured" (shown on a staff shelf)
// or "hidden" (removed from every shelf, search and recommendation in the app).
const curatedSchema = new mongoose.Schema(
  {
    movieId: { type: Number, required: true, unique: true },
    kind: { type: String, enum: ["featured", "hidden"], required: true, index: true },
    title: { type: String, required: true, maxlength: 300 },
    poster_path: { type: String, default: null, maxlength: 200 },
    vote_average: { type: Number, default: 0, min: 0, max: 10 },
    release_date: { type: String, default: "", maxlength: 10 },
    note: { type: String, default: "", maxlength: 200 },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true },
);

export default mongoose.model("CuratedMovie", curatedSchema);
