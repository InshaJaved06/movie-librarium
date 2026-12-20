import mongoose from "mongoose";

// One review per (user, movie): a 1-5 star rating plus optional text.
const reviewSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    movieId: { type: Number, required: true, index: true },
    movieTitle: { type: String, default: "", maxlength: 300 },
    poster_path: { type: String, default: null, maxlength: 200 },
    rating: { type: Number, required: true, min: 1, max: 5, validate: Number.isInteger },
    text: { type: String, default: "", maxlength: 2000 },
    hidden: { type: Boolean, default: false }, // set by admin moderation
  },
  { timestamps: true },
);
reviewSchema.index({ user: 1, movieId: 1 }, { unique: true });

export default mongoose.model("Review", reviewSchema);
