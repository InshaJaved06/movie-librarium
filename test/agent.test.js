// Unit tests for the AI librarian (no database, no network: fetch is stubbed).
// Run with:  cd server && node --test test/agent.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { runAgent, execTool, pickProvider, TOOLS, SECTIONS, AgentError } from "../lib/agent.js";

const movie = (id, title, extra = {}) => ({ id, title, release_date: "2010-07-16", vote_average: 8.4, poster_path: `/p${id}.jpg`, overview: `About ${title}`, ...extra });

function makeFetch({ llm = [], tmdbCalls = [], llmCalls = [], llmStatus = 200 } = {}) {
  const queue = [...llm];
  return async (url, opts = {}) => {
    const u = new URL(url);
    const json = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
    if (u.hostname === "api.themoviedb.org") {
      tmdbCalls.push({ path: u.pathname.replace("/3", ""), params: Object.fromEntries(u.searchParams) });
      const p = u.pathname.replace("/3", "");
      if (p === "/search/movie") return json({ results: [movie(1, "Inception"), movie(2, "Interstellar")] });
      if (p === "/discover/movie") return json({ results: [10, 11, 12, 13, 14, 15].map((i) => movie(i, `Film ${i}`)) });
      if (p === "/movie/now_playing" || p === "/movie/top_rated") return json({ results: [movie(20, "Fresh One"), movie(21, "Fresh Two")] });
      if (p === "/movie/1") return json({ ...movie(1, "Inception"), runtime: 148, genres: [{ name: "Sci-Fi" }], credits: { crew: [{ job: "Director", name: "C. Nolan" }], cast: [{ name: "Leo" }] } });
      if (p === "/movie/1/watch/providers") return json({ results: { PK: { flatrate: [{ provider_name: "Netflix" }] } } });
      return json({ results: [] });
    }
    llmCalls.push({ url, headers: opts.headers, body: JSON.parse(opts.body) });
    if (llmStatus !== 200) return json({ error: { message: "boom" } }, llmStatus);
    return json(queue.shift());
  };
}
const ENV = { TMDB_TOKEN: "t" };
const ask = (text) => [{ role: "user", text }];

test("every tool has a name, description and valid schema", () => {
  assert.equal(TOOLS.length, 8);
  for (const t of TOOLS) {
    assert.ok(t.name && t.description && t.properties && Array.isArray(t.required));
    t.required.forEach((r) => assert.ok(r in t.properties, `${t.name}.${r}`));
  }
  assert.equal(SECTIONS.length, 12);
});

test("provider selection prefers Claude, then Gemini, else null", () => {
  assert.equal(pickProvider({}), null);
  assert.equal(pickProvider({ GEMINI_API_KEY: "g" }).name, "gemini");
  assert.equal(pickProvider({ GEMINI_API_KEY: "g", ANTHROPIC_API_KEY: "a" }).name, "claude");
});

test("missing TMDB token is reported clearly", async () => {
  await assert.rejects(() => runAgent({ messages: ask("hi"), env: {}, fetchImpl: makeFetch() }), AgentError);
});

test("basic mode: 'take me to horror' walks the visitor there", async () => {
  const r = await runAgent({ messages: ask("Take me to horror please"), env: ENV, fetchImpl: makeFetch() });
  assert.equal(r.mode, "basic");
  assert.deepEqual(r.actions, [{ type: "goto", section: "Horror" }]);
  assert.match(r.reply, /Horror/);
});

test("basic mode: a mood returns movie cards from the right genre", async () => {
  const tmdbCalls = [];
  const r = await runAgent({ messages: ask("recommend something scary"), env: ENV, fetchImpl: makeFetch({ tmdbCalls }) });
  assert.equal(r.cards.length, 5);
  assert.equal(tmdbCalls[0].params.with_genres, "27");
  assert.deepEqual(r.actions, [{ type: "goto", section: "Horror" }]);
});

test("basic mode: a title falls back to search", async () => {
  const r = await runAgent({ messages: ask("find inception"), env: ENV, fetchImpl: makeFetch() });
  assert.equal(r.cards[0].title, "Inception");
});

test("Claude agent loop: runs tools, returns cards, actions and the final text", async () => {
  const llmCalls = [];
  const fetchImpl = makeFetch({
    llmCalls,
    llm: [
      { stop_reason: "tool_use", content: [
        { type: "text", text: "Let me look." },
        { type: "tool_use", id: "tu1", name: "search_movies", input: { query: "inception" } },
        { type: "tool_use", id: "tu2", name: "go_to_section", input: { section: "sci-fi" } },
      ] },
      { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu3", name: "present_movies", input: { movie_ids: [1, 2, 999] } }] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "Try Inception, it is a classic." }] },
    ],
  });
  const r = await runAgent({ messages: ask("something like inception"), userName: "Insha", env: { ...ENV, ANTHROPIC_API_KEY: "k" }, fetchImpl });
  assert.equal(r.mode, "ai");
  assert.equal(r.provider, "claude");
  assert.equal(r.reply, "Try Inception, it is a classic.");
  assert.deepEqual(r.cards.map((c) => c.id), [1, 2]); // 999 was never returned by a tool, so it is skipped
  assert.deepEqual(r.actions, [{ type: "goto", section: "Sci-Fi" }]);
  assert.equal(llmCalls.length, 3);
  assert.equal(llmCalls[0].headers["x-api-key"], "k");
  assert.equal(llmCalls[0].body.tools.length, 8);
  assert.match(llmCalls[0].body.system, /signed in as Insha/);
  const toolResults = llmCalls[1].body.messages.at(-1).content;
  assert.equal(toolResults[0].type, "tool_result");
  assert.equal(toolResults[0].tool_use_id, "tu1");
  assert.match(toolResults[0].content, /Inception/);
});

test("Gemini agent loop: functionCall -> functionResponse -> answer", async () => {
  const llmCalls = [];
  const fetchImpl = makeFetch({
    llmCalls,
    llm: [
      { candidates: [{ content: { parts: [{ functionCall: { name: "where_to_watch", args: { movie_id: 1 } } }] } }] },
      { candidates: [{ content: { parts: [{ text: "It is on Netflix in Pakistan." }] } }] },
    ],
  });
  const r = await runAgent({ messages: ask("where can I watch inception"), env: { ...ENV, GEMINI_API_KEY: "g" }, fetchImpl });
  assert.equal(r.provider, "gemini");
  assert.equal(r.reply, "It is on Netflix in Pakistan.");
  assert.equal(llmCalls[0].headers["x-goog-api-key"], "g");
  assert.equal(llmCalls[0].body.tools[0].functionDeclarations.length, 8);
  assert.equal(llmCalls[0].body.tools[0].functionDeclarations[0].parameters.type, "OBJECT");
  const fr = llmCalls[1].body.contents.at(-1).parts[0].functionResponse;
  assert.equal(fr.name, "where_to_watch");
  assert.deepEqual(fr.response.result.stream, ["Netflix"]);
});

test("if the AI service fails, the librarian falls back to basic mode", async () => {
  const r = await runAgent({ messages: ask("take me to comedy"), env: { ...ENV, ANTHROPIC_API_KEY: "k" }, fetchImpl: makeFetch({ llmStatus: 500 }) });
  assert.equal(r.mode, "basic");
  assert.match(r.note, /basic mode/i);
  assert.deepEqual(r.actions, [{ type: "goto", section: "Comedy" }]);
});

test("tools validate their input and respect admin-hidden movies", async () => {
  const ctx = { tmdb: async () => ({ results: [movie(1, "A"), movie(2, "B")] }), taste: async () => ({ signedIn: false }), seen: new Map(), cardIds: [], actions: [], hidden: new Set([2]) };
  const found = await execTool("search_movies", { query: "x" }, ctx);
  assert.deepEqual(found.movies.map((m) => m.id), [1]);
  assert.match((await execTool("go_to_section", { section: "Mars" }, ctx)).error, /Unknown section/);
  assert.match((await execTool("open_movie", { movie_id: "abc" }, ctx)).error, /valid movie_id/);
  assert.match((await execTool("nope", {}, ctx)).error, /Unknown tool/);
});
