import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
const database = "portfolio_test_" + randomUUID().replaceAll("-", "");
Object.assign(process.env, {
  MONGODB_URI: "mongodb://127.0.0.1:27017/" + database,
  HOST: "127.0.0.1",
  TRUSTED_PROXIES: "loopback",
  PORT: "18800",
  ADMIN_API_KEY: "a".repeat(48),
  COOKIE_SECRET: "b".repeat(48),
  LOCAL_CHAT: "true",
  GEMINI_API_KEY: "",
  OPENAI_API_KEY: "",
  ANTHROPIC_API_KEY: "",
  FRONTEND_ORIGINS: "http://localhost:3000, https://salmanfarisdev.vercel.app/",
  NODE_ENV: "test",
  GITHUB_USERNAME: "salman9633",
  GITLAB_USERNAME: "salmanfaris9633",
  GITHUB_TOKEN: "github-test",
  GITLAB_TOKEN: "gitlab-test",
  DAILY_REQUESTS: "10",
  DAILY_TOKENS: "200000",
});
test("portfolio flow", async (t) => {
  const { server } = await import("../dist/index.js");
  const { default: mongoose } = await import("mongoose");
  const {
    ProviderUsage: usage,
    ChatMessage,
    ChatSession,
    ResumeContext,
    AuditLog,
    Visitor,
    Visit,
  } = await import("../dist/src/models/index.js");
  t.after(async () => {
    server.close();
    assert.equal(mongoose.connection.name, database);
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  if (!server.listening) await once(server, "listening");
  await t.test(
    "PDF.js loads canvas support and extracts résumé sections",
    async () => {
      assert.equal(typeof globalThis.DOMMatrix, "function");
      assert.equal(typeof globalThis.Path2D, "function");
      const context = await ResumeContext.findOne({ active: true }).lean();
      assert.ok(context.facts.some(({ section }) => section === "SKILLS"));
    },
  );
  await t.test(
    "Mongoose validation, collection names and retention",
    async () => {
      assert.equal(ChatMessage.collection.name, "chat_messages");
      assert.equal(ChatSession.collection.name, "chat_sessions");
      assert.equal(await ResumeContext.countDocuments({ active: true }), 1);
      await assert.rejects(
        ChatMessage.create({
          sessionId: randomUUID(),
          seq: 0,
          role: "system",
          content: "invalid",
          createdAt: new Date(),
        }),
        mongoose.Error.ValidationError,
      );
      for (const [model, field] of [
        [ChatMessage, "createdAt"],
        [ChatSession, "lastMessageAt"],
      ]) {
        const indexes = await model.listIndexes();
        assert.equal(
          indexes.find((index) => index.key[field] === 1)?.expireAfterSeconds,
          90 * 86400,
        );
      }
    },
  );
  let cookie = "";
  const request = (path, body, headers = {}) =>
    fetch("http://127.0.0.1:18800" + path, {
      method: body ? "POST" : "GET",
      headers: {
        cookie,
        origin: "http://localhost:3000",
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    });
  assert.equal((await request("/health")).status, 200);
  await t.test(
    "CORS allows credentialed portfolio requests only from approved origins",
    async () => {
      const origin = "https://salmanfarisdev.vercel.app";
      const preflight = await fetch("http://127.0.0.1:18800/api/visit", {
        method: "OPTIONS",
        headers: {
          origin,
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type",
        },
      });
      assert.equal(preflight.status, 204);
      assert.equal(
        preflight.headers.get("access-control-allow-origin"),
        origin,
      );
      assert.equal(
        preflight.headers.get("access-control-allow-credentials"),
        "true",
      );
      const denied = await request("/health", undefined, {
        origin: "https://unrelated.vercel.app",
      });
      assert.equal(denied.status, 403);
      assert.equal(denied.headers.get("access-control-allow-origin"), null);
    },
  );
  await t.test(
    "Activity serves a bounded cold response, shares refreshes and restores snapshots",
    async () => {
      const realFetch = global.fetch;
      let calls = 0;
      const gate = Promise.withResolvers();
      const year = new Date().getUTCFullYear();
      global.fetch = async (url, options) => {
        if (url.startsWith("http://127.0.0.1")) return realFetch(url, options);
        await gate.promise;
        const headers = new Headers(options.headers);
        assert.equal(
          headers.get("authorization"),
          url.startsWith("https://api.github.com/")
            ? "Bearer github-test"
            : null,
        );
        const authenticated =
          url.startsWith("https://gitlab.com/api/v4/") &&
          !url.includes("/users?");
        assert.equal(
          headers.get("private-token"),
          authenticated ? "gitlab-test" : null,
        );
        if (url.startsWith("https://gitlab.com/")) {
          assert.equal(options.redirect, "error");
          const profile = {
            username: "salmanfaris9633",
            avatar_url: "https://gitlab.com/avatar.png",
            email: "private-detail",
          };
          if (url.includes("/calendar.json"))
            return Response.json({
              [year + "-01-01"]: 5,
              [year - 1 + "-12-31"]: 3,
            });
          if (url.includes("/users?")) return Response.json([profile]);
          if (url.endsWith("/user")) return Response.json(profile);
          if (url.includes("/projects?"))
            return Response.json(
              [1, 2, 3].map((id) => ({ id, name: "private-detail" })),
            );
          if (url.endsWith("/languages"))
            return Response.json(
              url.includes("/3/") ? { Go: 100 } : { Go: 40, TypeScript: 60 },
            );
          return Response.json([], {
            headers: { "x-total": url.includes("merged") ? "2" : "5" },
          });
        }
        calls++;
        if (url.includes("/repos?"))
          return Response.json([
            {
              name: "demo",
              private: false,
              language: "TypeScript",
              fork: false,
              forks_count: 2,
              stargazers_count: 4,
            },
            {
              name: "fork",
              private: false,
              language: "Go",
              fork: true,
              forks_count: 2,
              stargazers_count: 1,
            },
            {
              name: "private",
              private: true,
              language: "Go",
              fork: false,
              forks_count: 2,
              stargazers_count: 30,
            },
          ]);
        if (url.includes("/search/commits"))
          return Response.json({
            items: [
              {
                repository: { full_name: "owner/demo", private: false },
                commit: { committer: { date: "2026-01-02T03:04:05Z" } },
              },
            ],
          });
        if (url.includes("api.github.com/users/"))
          return Response.json({
            avatar_url: "https://avatars.githubusercontent.com/u/1",
            followers: 4,
            following: 7,
            created_at: year - 2 + "-08-04T00:00:00Z",
          });
        const from = new URL(url).searchParams.get("from");
        if (from) {
          const requested = Number(from.slice(0, 4));
          assert.equal(
            new URL(url).searchParams.get("to"),
            requested + "-12-31",
          );
          const label =
            requested === year
              ? "42 contributions"
              : requested === year - 1
                ? "1,205 contributions"
                : "1 contribution";
          return new Response("<h2>" + label + " in " + requested + "</h2>");
        }
        return new Response(
          '<h2>90 contributions\n in the last year</h2><td data-date="2026-01-01" id="day"></td><tool-tip for="day">90 contributions on January 1st.</tool-tip>',
        );
      };
      try {
        const get = async () => (await request("/api/github/activity")).json();
        const { warmActivity, activityCache } =
          await import("../dist/src/services/activity.service.js");
        const coldStart = performance.now();
        const cold = await request("/api/github/activity");
        console.log(
          "Local cold activity HTTP response (ms)",
          Math.round(performance.now() - coldStart),
        );
        assert.equal(cold.status, 202);
        assert.equal(cold.headers.get("retry-after"), "3");
        assert.equal((await cold.json()).refreshing, true);
        gate.resolve();
        await Promise.all([warmActivity(), warmActivity()]);
        const [feed, second] = await Promise.all([get(), get()]);
        assert.deepEqual(feed, second);
        assert.equal(feed.refreshing, false);
        assert.deepEqual(feed, await get());
        assert.equal(calls, 7);
        assert.equal(feed.personal.followers, 4);
        assert.equal(feed.personal.forksEarned, 4);
        assert.deepEqual(feed.personal.languages, { TypeScript: 1 });
        assert.equal(feed.company.mergeRequestsCreated, 5);
        assert.equal(feed.company.mergeRequestsMerged, 2);
        assert.equal(feed.company.memberProjects, 3);
        assert.equal(feed.company.topLanguage, "TypeScript");
        assert.equal(feed.company.issuesCreated, 5);
        assert.equal(feed.personal.calendar["2026-01-01"], 90);
        assert.equal(feed.company.calendar[year + "-01-01"], 5);
        assert.equal(feed.company.activeDays, 2);
        assert.equal(feed.company.contributions, 8);
        assert.equal(feed.company.currentYearContributions, 5);
        assert.equal(feed.company.partial, false);
        assert.doesNotMatch(
          JSON.stringify(feed),
          /private-detail|github-test|gitlab-test/,
        );
        assert.equal(feed.publicRepositories, 2);
        assert.equal(feed.starsEarned, 5);
        assert.equal(feed.contributions, 90);
        assert.equal(feed.currentYearContributions, 42);
        assert.equal(feed.totalContributions, 1248);
        assert.equal(feed.activeRepo, "owner/demo");
        assert.equal(feed.lastCommit, "2026-01-02T03:04:05Z");
        assert.equal(feed.topLanguage, "TypeScript");
        const { ActivitySnapshot } =
          await import("../dist/src/models/index.js");
        const rows = await ActivitySnapshot.find().lean();
        assert.equal(rows.length, 2);
        assert.doesNotMatch(
          JSON.stringify(rows),
          /github-test|gitlab-test|private-detail/,
        );
        const old = new Date(Date.now() - 3600000);
        await ActivitySnapshot.updateOne(
          { _id: /^github:/ },
          {
            $set: {
              fetchedAt: old,
              payload: JSON.stringify({
                ...feed.personal,
                fetchedAt: old.toISOString(),
              }),
            },
          },
        );
        const started = Promise.withResolvers();
        const release = Promise.withResolvers();
        let loads = 0;
        const restarted = activityCache(
          "github",
          "salman9633",
          "github-test",
          async () => {
            loads++;
            started.resolve();
            return release.promise;
          },
        );
        const tasks = [restarted.warm(), restarted.warm()];
        await started.promise;
        assert.equal(restarted.current().stale, true);
        assert.equal(restarted.current().totalContributions, 1248);
        release.resolve(null);
        await Promise.all(tasks);
        assert.equal(loads, 1);
        assert.equal(restarted.current().totalContributions, 1248);
        const before = performance.now();
        await get();
        console.log(
          "Local cached activity HTTP response (ms)",
          Math.round(performance.now() - before),
        );
      } finally {
        global.fetch = realFetch;
      }
    },
  );
  await t.test(
    "Wrong GitLab account cannot expose authenticated statistics",
    async () => {
      const { getGitlabActivity } =
        await import("../dist/src/services/gitlab.service.js?wrongUser");
      const original = global.fetch;
      const calls = [];
      try {
        global.fetch = async (url) => {
          calls.push(url);
          if (url.endsWith("/user"))
            return Response.json({ username: "other" });
          if (url.endsWith("calendar.json"))
            return Response.json({ "2026-01-01": 3 });
          return new Response(null, { status: 429 });
        };
        const result = await getGitlabActivity();
        assert.equal(calls.length, 3);
        assert.equal(result.memberProjects, null);
        assert.equal(result.topLanguage, null);
        assert.equal(result.contributions, 3);
        assert.equal(result.partial, true);
      } finally {
        global.fetch = original;
      }
    },
  );
  await t.test(
    "A missing historical calendar never produces an incomplete lifetime count",
    async () => {
      const { getGithubActivity } =
        await import("../dist/src/services/github.service.js?missingYear");
      const year = new Date().getUTCFullYear();
      const original = global.fetch;
      try {
        global.fetch = async (url) => {
          if (url.includes("api.github.com/users/"))
            return Response.json({
              avatar_url: "https://avatars.githubusercontent.com/u/1",
              followers: 4,
              following: 7,
              created_at: year - 1 + "-01-01T00:00:00Z",
            });
          if (url.includes("from=" + year))
            return new Response("No contributions in " + year);
          return new Response("12 contributions in the last year");
        };
        const feed = await getGithubActivity();
        assert.equal(feed.contributions, 12);
        assert.equal(feed.currentYearContributions, 0);
        assert.equal(feed.totalContributions, null);
        assert.equal(feed.partial, true);
      } finally {
        global.fetch = original;
      }
    },
  );
  assert.equal(
    (
      await request("/api/chat/status", undefined, {
        origin: "https://untrusted.example",
      })
    ).status,
    403,
  );
  assert.equal((await request("/admin/stats")).status, 401);
  const visit = await request(
    "/api/visit",
    { path: "/" },
    { "x-forwarded-for": "1.1.1.1, 8.8.8.8" },
  );
  assert.equal(visit.headers.get("access-control-allow-credentials"), "true");
  assert.match(visit.headers.get("set-cookie"), /HttpOnly/);
  cookie = visit.headers.get("set-cookie").split(";")[0];
  assert.equal((await visit.json()).recorded, true);
  const first = await Visit.findOne().lean();
  assert.equal(first.ipAddress, "8.8.8.8");
  assert.equal(first.location.country, "US");
  assert.equal((await Visitor.findOne()).location.country, "US");
  assert.equal(
    (await (await request("/api/visit", {})).json()).recorded,
    false,
  );
  assert.equal((await Visitor.findOne()).location, null);
  assert.equal((await Visitor.findOne()).ipAddress, "127.0.0.1");
  assert.equal(
    (await request("/api/chat/start", { isAnonymous: true })).status,
    200,
  );
  assert.equal(
    (await request("/api/chat/message", { message: " ".repeat(3) })).status,
    400,
  );
  for (const [message, pattern] of [
    ["What are his skills?", /TypeScript/],
    ["Show me his projects", /Banking/],
    ["Where has he worked?", /Pixel Mind/],
  ]) {
    const response = await request("/api/chat/message", { message });
    assert.match(response.headers.get("content-type"), /event-stream/);
    const text = await response.text();
    assert.match(text, pattern);
    assert.match(text, /data: \[DONE\]/);
  }
  assert.equal(
    (await (await request("/api/chat/history")).json()).messages.length,
    6,
  );
  assert.deepEqual(
    await (
      await request("/api/chat/history", undefined, { cookie: cookie + "bad" })
    ).json(),
    { messages: [] },
  );
  const { configEnv } = await import("../dist/src/config/env.js");
  assert.equal(configEnv.LOCAL_CHAT, true);
  assert.equal(configEnv.SECURE_COOKIES, false);
  assert.deepEqual(configEnv.PROVIDERS, []);
  const admin = { "x-api-key": configEnv.ADMIN_API_KEY };
  assert.equal(
    (await (await request("/admin/stats", undefined, admin)).json()).visits,
    1,
  );
  assert.equal((await request("/admin/resume/reindex", {}, admin)).status, 200);
  await t.test(
    "Chat contact and page-load audit events share the same visitor",
    async () => {
      assert.equal(
        (await request("/api/chat/start", { name: "Ava", email: "invalid" }))
          .status,
        400,
      );
      assert.equal(
        (
          await request("/api/chat/start", {
            name: "Ava",
            email: "Ava@example.com",
          })
        ).status,
        200,
      );
      assert.equal(await Visitor.countDocuments(), 1);
      const visitor = await Visitor.findOne({ visitorId: first.visitorId });
      assert.equal(visitor.email, "ava@example.com");
      assert.equal(visitor.name, "Ava");
      assert.equal(visitor.isAnonymous, false);
      assert.equal(visitor.visitCount, 1);
      const events = await AuditLog.find({ visitorId: first.visitorId }).lean();
      const loads = events.filter((e) => e.route === "/api/visit");
      assert.equal(loads.length, 2);
      assert.equal(
        loads.find((e) => e.ipAddress === "8.8.8.8").location.country,
        "US",
      );
      assert.equal(
        events.filter(
          (e) =>
            e.route === "/api/chat/message" && e.status === 200 && !e.aborted,
        ).length,
        3,
      );
      assert.doesNotMatch(
        JSON.stringify(events),
        /ava@example|What are his skills|requestBody|responseBody/i,
      );
    },
  );
  await t.test(
    "API errors include safe messages and validation details",
    async (t) => {
      const invalid = await request("/api/chat/start", {
        name: "Ava",
        email: "invalid",
      });
      const body = await invalid.json();
      assert.equal(invalid.status, 400);
      assert.equal(body.code, "VALIDATION_ERROR");
      assert.equal(body.message, body.fields.email);
      assert.match(body.message, /valid email/);
      const malformed = await fetch("http://127.0.0.1:18800/api/visit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{",
      });
      assert.equal((await malformed.json()).code, "INVALID_JSON");
      assert.equal(
        (await (await request("/missing")).json()).code,
        "NOT_FOUND",
      );
      assert.equal(
        (await (await request("/admin/stats")).json()).code,
        "ADMIN_UNAUTHORIZED",
      );
      const missing = await request(
        "/api/chat/message",
        { message: "Hello" },
        { cookie: "" },
      );
      assert.equal((await missing.json()).code, "VISITOR_REQUIRED");
      t.mock.method(ChatSession, "findOne", async () => {
        throw Error("private database details");
      });
      const response = await request("/api/chat/history");
      assert.equal(response.status, 500);
      const failure = await response.json();
      assert.equal(failure.code, "SESSION_LOOKUP_FAILED");
      assert.doesNotMatch(
        JSON.stringify(failure),
        /private database details|stack/,
      );
    },
  );
  await t.test(
    "A failed streamed reply releases the session and returns a terminal error",
    async (t) => {
      t.mock.method(ChatMessage, "insertMany", async () => {
        throw Error("private storage details");
      });
      const response = await request("/api/chat/message", {
        message: "Skills?",
      });
      const text = await response.text();
      assert.match(text, /event: error/);
      assert.match(text, /MESSAGE_FAILED/);
      assert.doesNotMatch(text, /private storage details|\[DONE\]/);
      assert.equal(
        await ChatSession.countDocuments({ busyUntil: { $exists: true } }),
        0,
      );
      const limited = await request("/api/chat/message", { message: "Again" });
      assert.equal(limited.status, 429);
      const failure = await limited.json();
      assert.equal(failure.code, "RATE_LIMITED");
      assert.equal(
        failure.retryAfter,
        Number(limited.headers.get("Retry-After")),
      );
    },
  );
  await t.test("mocked 429 failover, usage and exhausted budget", async () => {
    const originalProviders = configEnv.PROVIDERS;
    const original = global.fetch;
    try {
      configEnv.PROVIDERS = [
        { provider: "gemini", model: configEnv.GEMINI_MODEL, key: "mock" },
        { provider: "openai", model: configEnv.OPENAI_MODEL, key: "mock" },
      ];
      const { choices, generate } =
        await import("../dist/src/services/providers.service.js?mock");
      global.fetch = async (url) =>
        url.includes("googleapis")
          ? new Response("", { status: 429 })
          : new Response(
              "data: " +
                JSON.stringify({
                  choices: [{ delta: { content: "hello" } }],
                  usage: { prompt_tokens: 20, completion_tokens: 2 },
                }) +
                "\n\ndata: [DONE]\n\n",
            );
      let result = "";
      const answer = await generate(
        "gemini",
        "profile",
        [{ role: "user", content: "Hi" }],
        (delta) => (result += delta),
      );
      assert.equal(answer.provider, "openai");
      assert.equal(result, "hello");
      assert.equal((await usage.findOne({ provider: "openai" })).tokens, 22);
      await usage.updateOne({ provider: "openai" }, { $set: { requests: 10 } });
      assert.equal((await choices()).length, 0);
    } finally {
      configEnv.PROVIDERS = originalProviders;
      global.fetch = original;
    }
  });
});
