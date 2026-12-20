import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import path from "node:path";
import { fileURLToPath } from "node:url";
import authRoutes from "./routes/auth.js";
import watchlistRoutes from "./routes/watchlist.js";
import favoriteRoutes from "./routes/favorites.js";
import recentRoutes from "./routes/recent.js";
import reviewRoutes from "./routes/reviews.js";
import recommendationRoutes from "./routes/recommendations.js";
import contentRoutes from "./routes/content.js";
import adminRoutes from "./routes/admin.js";
import agentRoutes from "./routes/agent.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
app.set("trust proxy", 2);
  // Only needed when the React app is served from another origin than this API.
  if (process.env.CLIENT_ORIGIN) {
    app.use(cors({ origin: process.env.CLIENT_ORIGIN, credentials: true }));
  }

  app.use(express.json({ limit: "10kb" }));
  app.use(cookieParser());

  app.get("/api/health", (req, res) => res.json({ ok: true }));
  app.use("/api/auth", authRoutes);
  app.use("/api/watchlist", watchlistRoutes);
  app.use("/api/favorites", favoriteRoutes);
  app.use("/api/recent", recentRoutes);
  app.use("/api/reviews", reviewRoutes);
  app.use("/api/recommendations", recommendationRoutes);
  app.use("/api/content", contentRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api/agent", agentRoutes);
  app.use("/api", (req, res) => res.status(404).json({ error: "Not found." }));

  // In production, serve the built React app (run "npm run build" in the project root first).
  if (process.env.NODE_ENV === "production") {
    const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist");
    app.use(express.static(dist));
    app.use((req, res) => res.sendFile(path.join(dist, "index.html")));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err?.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid JSON." });
    console.error(err);
    res.status(500).json({ error: "Something went wrong on the server." });
  });

  return app;
}
