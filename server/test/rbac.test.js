// Access control across the whole API: every route is read from index.js
// (its own routes and the mounted route files), then each guarded route is called as a
// visitor (expect 401) and as a student (admin routes: expect 403). The public
// and student-level routes are pinned, so a new or weakened route fails this
// test until it is listed on purpose. Public routes are not called (payment gateway, mail,
// Google Sheets). Real server, throwaway mongod.
const { test, before, after, mock } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { startTestServer } = require("./testServer");

const PUBLIC = [
  "GET /", "GET /api/health",
  "GET /api/blogs/", "GET /api/blogs/:id", "GET /api/events/", "GET /api/jobs/", "GET /api/jobs/:id",
  "GET /api/programs/search", "GET /api/success-stories/", "GET /api/videos/", "GET /api/videos/:id",
  "GET /sitemap.xml",
  "POST /api/auth/forgot-password", "POST /api/auth/google", "POST /api/auth/login", "POST /api/auth/reset-password",
  "POST /api/create-payment", "POST /api/payment/cancel", "POST /api/payment/fail", "POST /api/payment/success",
  "POST /api/users/",
];

// Routes any signed-in user may use. Each acts only on the caller's own records.
const LOGIN_ONLY = [
  "DELETE /api/documents/", "GET /api/auth/me", "GET /api/documents/", "GET /api/documents/proxy",
  "GET /api/users/me/progress-tracker", "POST /api/documents/", "POST /api/jobs/:id/apply",
  "POST /api/documents/upload-signature", "POST /api/send-message/", "PUT /api/documents/", "PUT /api/users/me/profile",
];

let srv, routes, student;
before(async () => {
  srv = await startTestServer(mock); // loads config/db before the route files below
  const { authenticateToken, requireAdmin } = require("../middleware/auth");
  const index = fs.readFileSync(path.join(__dirname, "../index.js"), "utf8");
  const files = {};
  for (const [, name, file] of index.matchAll(/const \{?\s*(\w+)\s*\}?\s*= require\("\.\/routes\/(\w+)"\)/g)) files[name] = file;
  const mounts = [...index.matchAll(/app\.use\(\s*(?:"([^"]+)",\s*)?(\w+)\s*\)/g)]
    .filter(([, , name]) => files[name])
    .map(([, prefix = "", name]) => ({ prefix, file: files[name] }));

  const onDisk = fs.readdirSync(path.join(__dirname, "../routes")).map((f) => f.replace(/\.js$/, ""));
  assert.deepEqual(onDisk.filter((f) => !mounts.some((m) => m.file === f)), [], "a route file is not mounted where this test can see it");

  routes = [...index.matchAll(/app\.(get|post|put|patch|delete)\(\s*"([^"]+)"/g)]
    .map(([, method, url]) => ({ key: `${method.toUpperCase()} ${url}`, guard: "public" })); // declared on app, no guard
  for (const { prefix, file } of mounts) {
    const mod = require(`../routes/${file}`);
    const router = typeof mod === "function" ? mod : Object.values(mod).find((v) => typeof v === "function" && v.stack);
    for (const layer of router.stack) {
      if (!layer.route) continue;
      const fns = layer.route.stack.map((l) => l.handle);
      const guard = fns.includes(requireAdmin) ? "admin" : fns.includes(authenticateToken) ? "login" : "public";
      for (const method of Object.keys(layer.route.methods)) {
        routes.push({ key: `${method.toUpperCase()} ${prefix}${layer.route.path}`, guard });
      }
    }
  }
  student = (await srv.call("POST", "/api/users", { name: "S", email: "s@example.com", password: "secret123" })).body.token;
});
after(() => srv?.stop());

const ID = "64b7f0c2a1b2c3d4e5f60718";
const urlOf = (key) => key.split(" ")[1].replace(/:\w+/g, ID);

test("only the pinned routes are public or open to any student; every other route is admin-only", () => {
  const keys = (guard) => routes.filter((r) => r.guard === guard).map((r) => r.key).sort();
  assert.deepEqual(keys("public"), [...PUBLIC].sort());
  assert.deepEqual(keys("login"), [...LOGIN_ONLY].sort());
  assert.ok(routes.length >= 50, `found ${routes.length} routes`);
});

test("security: a visitor gets 401 on every login and admin route", async () => {
  for (const r of routes.filter((x) => x.guard !== "public")) {
    const [method] = r.key.split(" ");
    assert.equal((await srv.call(method, urlOf(r.key), method === "GET" ? undefined : {})).status, 401, r.key);
  }
});

test("security: a forged or expired-looking token gets 401 too", async () => {
  for (const r of routes.filter((x) => x.guard !== "public")) {
    const [method] = r.key.split(" ");
    assert.equal((await srv.call(method, urlOf(r.key), method === "GET" ? undefined : {}, `${student}x`)).status, 401, r.key);
  }
});

test("security: a student gets 403 on every admin route", async () => {
  const admin = routes.filter((x) => x.guard === "admin");
  assert.ok(admin.length >= 20);
  for (const r of admin) {
    const [method] = r.key.split(" ");
    assert.equal((await srv.call(method, urlOf(r.key), method === "GET" ? undefined : {}, student)).status, 403, r.key);
  }
});

test("performance: refusing a student on an admin route takes 1 user lookup", async (t) => {
  const counter = srv.countUserQueries(t);
  assert.equal((await srv.call("GET", "/api/users", undefined, student)).status, 403);
  assert.equal(counter.n, 1);
});
