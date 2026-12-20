import "dotenv/config";
import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
// Also read the front-end .env (one folder up) so the AI librarian can reuse VITE_TMDB_TOKEN.
dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });
import mongoose from "mongoose";
import { createApp } from "./app.js";

const { MONGODB_URI, JWT_SECRET, PORT = 5000 } = process.env;

if (!MONGODB_URI || !JWT_SECRET) {
  console.error('Missing MONGODB_URI or JWT_SECRET. Copy ".env.example" to ".env" and fill it in.');
  process.exit(1);
}

try {
  await mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  console.log("MongoDB connected");
} catch (err) {
  console.error("Could not connect to MongoDB:", err.message);
  console.error("Is MongoDB running? Check MONGODB_URI in server/.env (local service or Atlas connection string).");
  process.exit(1);
}

createApp().listen(PORT, () => console.log(`API running on http://localhost:${PORT}`));
