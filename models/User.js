import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ["user", "admin"], default: "user" },
    bio: { type: String, default: "", maxlength: 300 },
    favoriteGenres: { type: [Number], default: [] }, // TMDB genre ids, used for recommendations
    suspended: { type: Boolean, default: false },
    // Bumped on password change/reset so every older login cookie stops working.
    tokenVersion: { type: Number, default: 0 },
    // Password reset: only a SHA-256 hash of the emailed token is stored.
    resetTokenHash: { type: String, default: null, index: true },
    resetTokenExpires: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export default mongoose.model("User", userSchema);
