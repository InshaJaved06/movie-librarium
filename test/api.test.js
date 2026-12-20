// Integration tests: real Express app + in-memory MongoDB.
// Run with:  cd server && npm install && npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-secret-test-secret-test-secret";
process.env.ADMIN_EMAIL = "boss@example.com";

const { createApp } = await import("../app.js");
const { outbox } = await import("../lib/mailer.js");

let mongod;
let app;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  app = createApp();
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

const movie = (id, extra = {}) => ({ id, title: `Movie ${id}`, poster_path: "/x.jpg", vote_average: 7, release_date: "2020-01-01", ...extra });

// returns a supertest agent that keeps its login cookie
async function signup(name, email, password = "password123") {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/signup").send({ name, email, password });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { agent, user: res.body.user };
}

test("signup, me, logout, login", async () => {
  const { agent, user } = await signup("Ann One", "ann@example.com");
  assert.equal(user.role, "user");
  assert.equal((await agent.get("/api/auth/me")).body.user.email, "ann@example.com");
  await agent.post("/api/auth/logout");
  assert.equal((await agent.get("/api/auth/me")).body.user, null);
  assert.equal((await agent.post("/api/auth/login").send({ email: "ann@example.com", password: "wrongwrong" })).status, 401);
  assert.equal((await agent.post("/api/auth/login").send({ email: "ann@example.com", password: "password123" })).status, 200);
});

test("profile editing", async () => {
  const { agent } = await signup("Pat Profile", "pat@example.com");
  const ok = await agent.patch("/api/auth/profile").send({ name: "Patricia", bio: "Hello", favoriteGenres: [28, 35, 28] });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.name, "Patricia");
  assert.deepEqual(ok.body.user.favoriteGenres, [28, 35]);
  assert.equal((await agent.patch("/api/auth/profile").send({ favoriteGenres: [1, 2, 3, 4, 5, 6] })).status, 400);
  assert.equal((await agent.patch("/api/auth/profile").send({ name: "x" })).status, 400);
});

test("change password signs out other devices but not this one", async () => {
  const { agent } = await signup("Chad Change", "chad@example.com");
  const other = request.agent(app);
  await other.post("/api/auth/login").send({ email: "chad@example.com", password: "password123" });

  assert.equal((await agent.post("/api/auth/change-password").send({ currentPassword: "nope-nope", newPassword: "newpassword1" })).status, 400);
  assert.equal((await agent.post("/api/auth/change-password").send({ currentPassword: "password123", newPassword: "newpassword1" })).status, 200);

  assert.equal((await agent.get("/api/auth/me")).body.user.email, "chad@example.com"); // still logged in
  assert.equal((await other.get("/api/auth/me")).body.user, null); // other device signed out
  assert.equal((await request(app).post("/api/auth/login").send({ email: "chad@example.com", password: "newpassword1" })).status, 200);
});

test("forgot and reset password", async () => {
  await signup("Fay Forgot", "fay@example.com");
  outbox.length = 0;

  // same answer whether or not the email exists
  const unknown = await request(app).post("/api/auth/forgot-password").send({ email: "nobody@example.com" });
  assert.equal(unknown.status, 200);
  assert.equal(outbox.length, 0);

  const known = await request(app).post("/api/auth/forgot-password").send({ email: "fay@example.com" });
  assert.equal(known.status, 200);
  assert.equal(known.body.message, unknown.body.message);
  assert.equal(outbox.length, 1);
  const token = outbox[0].text.match(/token=([a-f0-9]{64})/)[1];

  assert.equal((await request(app).post("/api/auth/reset-password").send({ token: "0".repeat(64), password: "brandnew123" })).status, 400);
  assert.equal((await request(app).post("/api/auth/reset-password").send({ token, password: "short" })).status, 400);
  assert.equal((await request(app).post("/api/auth/reset-password").send({ token, password: "brandnew123" })).status, 200);
  // one use only
  assert.equal((await request(app).post("/api/auth/reset-password").send({ token, password: "another1234" })).status, 400);
  assert.equal((await request(app).post("/api/auth/login").send({ email: "fay@example.com", password: "brandnew123" })).status, 200);
  assert.equal((await request(app).post("/api/auth/login").send({ email: "fay@example.com", password: "password123" })).status, 401);
});

test("favorites are separate from the watchlist", async () => {
  const { agent } = await signup("Fran Fav", "fran@example.com");
  await agent.post("/api/favorites").send(movie(1));
  await agent.post("/api/favorites").send(movie(1)); // no duplicate
  await agent.post("/api/watchlist").send(movie(2));
  assert.deepEqual((await agent.get("/api/favorites")).body.items.map((m) => m.id), [1]);
  assert.deepEqual((await agent.get("/api/watchlist")).body.items.map((m) => m.id), [2]);
  assert.equal((await agent.delete("/api/favorites/1")).status, 204);
  assert.equal((await agent.get("/api/favorites")).body.items.length, 0);
  assert.equal((await agent.post("/api/favorites").send({ id: "x" })).status, 400);
});

test("recently viewed: newest first, no duplicates, capped, clearable", async () => {
  const { agent } = await signup("Rex Recent", "rex@example.com");
  for (let i = 1; i <= 33; i++) await agent.post("/api/recent").send(movie(i));
  await agent.post("/api/recent").send(movie(5)); // moves to front
  const items = (await agent.get("/api/recent")).body.items;
  assert.equal(items.length, 30);
  assert.equal(items[0].id, 5);
  assert.equal(new Set(items.map((m) => m.id)).size, 30);
  assert.equal((await agent.delete("/api/recent")).status, 204);
  assert.equal((await agent.get("/api/recent")).body.items.length, 0);
});

test("reviews: write, update, average, validation, delete", async () => {
  const a = await signup("Rita Review", "rita@example.com");
  const b = await signup("Ron Review", "ron@example.com");
  assert.equal((await a.agent.put("/api/reviews/movie/50").send({ rating: 6 })).status, 400);
  assert.equal((await a.agent.put("/api/reviews/movie/50").send({ rating: 4, text: "Good", title: "Movie 50" })).status, 200);
  assert.equal((await b.agent.put("/api/reviews/movie/50").send({ rating: 2, text: "Meh" })).status, 200);
  assert.equal((await a.agent.put("/api/reviews/movie/50").send({ rating: 5, text: "Great on rewatch" })).status, 200); // update, not a 2nd review

  const guest = (await request(app).get("/api/reviews/movie/50")).body;
  assert.equal(guest.summary.count, 2);
  assert.equal(guest.summary.average, 3.5);
  assert.equal(guest.mine, null);
  const asA = (await a.agent.get("/api/reviews/movie/50")).body;
  assert.equal(asA.mine.rating, 5);
  assert.equal(asA.reviews.filter((r) => r.mine).length, 1);

  assert.equal((await request(app).put("/api/reviews/movie/50").send({ rating: 3 })).status, 401);
  assert.equal((await a.agent.delete("/api/reviews/movie/50")).status, 204);
  assert.equal((await request(app).get("/api/reviews/movie/50")).body.summary.count, 1);
});

test("recommendations are built from favorites, reviews and watched movies", async () => {
  const { agent } = await signup("Rob Reco", "rob@example.com");
  await agent.patch("/api/auth/profile").send({ favoriteGenres: [878] });
  await agent.post("/api/favorites").send(movie(10));
  await agent.put("/api/reviews/movie/11").send({ rating: 5, title: "Movie 11" });
  await agent.put("/api/reviews/movie/12").send({ rating: 1, title: "Movie 12" }); // disliked
  const r = (await agent.get("/api/recommendations")).body;
  assert.deepEqual(r.genres, [878]);
  const ids = r.seeds.map((s) => s.id);
  assert.ok(ids.includes(10) && ids.includes(11));
  assert.ok(!ids.includes(12));
  assert.ok(r.exclude.includes(12) && r.exclude.includes(10));
});

test("admin: bootstrap by ADMIN_EMAIL, access control, user management", async () => {
  const boss = await signup("Big Boss", "boss@example.com");
  assert.equal(boss.user.role, "admin");
  const mem = await signup("Mem Ber", "member@example.com");

  assert.equal((await mem.agent.get("/api/admin/stats")).status, 403);
  assert.equal((await request(app).get("/api/admin/stats")).status, 401);

  const stats = await boss.agent.get("/api/admin/stats");
  assert.equal(stats.status, 200);
  assert.ok(stats.body.totals.users >= 2);

  const list = await boss.agent.get("/api/admin/users?q=member@");
  assert.equal(list.body.users.length, 1);

  // can't demote/suspend/delete yourself
  assert.equal((await boss.agent.patch(`/api/admin/users/${boss.user.id}`).send({ suspended: true })).status, 400);
  assert.equal((await boss.agent.delete(`/api/admin/users/${boss.user.id}`)).status, 400);

  // suspend: existing session dies at once and login is refused
  assert.equal((await boss.agent.patch(`/api/admin/users/${mem.user.id}`).send({ suspended: true })).status, 200);
  assert.equal((await mem.agent.get("/api/watchlist")).status, 401);
  assert.equal((await request(app).post("/api/auth/login").send({ email: "member@example.com", password: "password123" })).status, 403);
  await boss.agent.patch(`/api/admin/users/${mem.user.id}`).send({ suspended: false });
  assert.equal((await request(app).post("/api/auth/login").send({ email: "member@example.com", password: "password123" })).status, 200);

  // promote then delete (their data goes with them)
  await mem.agent.put("/api/reviews/movie/77").send({ rating: 3, title: "Movie 77" });
  assert.equal((await boss.agent.delete(`/api/admin/users/${mem.user.id}`)).status, 204);
  assert.equal((await request(app).get("/api/reviews/movie/77")).body.summary.count, 0);
});

test("admin: review moderation hides reviews from others", async () => {
  const boss = await signup("Mod Boss", "boss@example.com").catch(async () => {
    const agent = request.agent(app);
    await agent.post("/api/auth/login").send({ email: "boss@example.com", password: "password123" });
    return { agent };
  });
  const mem = await signup("Rude Reviewer", "rude@example.com");
  await mem.agent.put("/api/reviews/movie/90").send({ rating: 1, text: "spam", title: "Movie 90" });
  const { reviews } = (await boss.agent.get("/api/admin/reviews?hidden=false")).body;
  const target = reviews.find((r) => r.movieId === 90);
  assert.ok(target);

  await boss.agent.patch(`/api/admin/reviews/${target.id}`).send({ hidden: true });
  const pub = (await request(app).get("/api/reviews/movie/90")).body;
  assert.equal(pub.summary.count, 0);
  assert.equal(pub.reviews.length, 0);
  assert.equal((await mem.agent.get("/api/reviews/movie/90")).body.mine.hidden, true); // author still sees it, flagged

  await boss.agent.delete(`/api/admin/reviews/${target.id}`);
  assert.equal((await mem.agent.get("/api/reviews/movie/90")).body.mine, null);
});

test("admin: content management (feature / hide movies)", async () => {
  const agent = request.agent(app);
  await agent.post("/api/auth/login").send({ email: "boss@example.com", password: "password123" });

  assert.equal((await agent.put("/api/admin/content/300").send({ kind: "nope", title: "X" })).status, 400);
  assert.equal((await agent.put("/api/admin/content/300").send({ kind: "featured", title: "Movie 300", poster_path: "/a.jpg" })).status, 200);
  assert.equal((await agent.put("/api/admin/content/301").send({ kind: "hidden", title: "Movie 301" })).status, 200);

  const pub = (await request(app).get("/api/content")).body; // public
  assert.deepEqual(pub.featured.map((m) => m.id), [300]);
  assert.deepEqual(pub.hiddenIds, [301]);

  // switching kind replaces, removing deletes
  await agent.put("/api/admin/content/300").send({ kind: "hidden", title: "Movie 300" });
  assert.deepEqual((await request(app).get("/api/content")).body.hiddenIds.sort(), [300, 301]);
  await agent.delete("/api/admin/content/300");
  await agent.delete("/api/admin/content/301");
  assert.deepEqual((await request(app).get("/api/content")).body, { featured: [], hiddenIds: [] });
});
