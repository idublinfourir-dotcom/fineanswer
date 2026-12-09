// Roles: admin is a per-user flag, granted only by an admin through
// PUT /api/users/:id/role. Real server, throwaway local mongod.
const { test, before, after, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const { ADMIN_EMAIL, googleToken, startTestServer } = require("./testServer");

let srv, collections, call;

before(async () => {
  srv = await startTestServer(mock);
  ({ collections, call } = srv);
});

after(() => srv?.stop());

beforeEach(async () => {
  await collections.users.deleteMany({});
});

// Signs up with email/password through the real route; returns { id, token, isAdmin }.
const signUp = async (email, extra = {}) => {
  const res = await call("POST", "/api/users", { name: "x", email, password: "secret123", ...extra });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { id: res.body.data._id, token: res.body.token, isAdmin: res.body.isAdmin };
};
const login = (email) => call("POST", "/api/auth/login", { email, password: "secret123" });
// A Google sign-in through the real route: the only kind of account that can be made admin.
const googleUp = async (email) => {
  const res = await call("POST", "/api/auth/google", { idToken: googleToken({ sub: `g-${email}`, email }) });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { id: res.body.data._id, token: res.body.token };
};
const makeAdmin = async (email) => {
  const u = await signUp(email);
  await collections.users.updateOne({ _id: new ObjectId(u.id) }, { $set: { isAdmin: true } });
  return u;
};
const setRole = (id, isAdmin, token) => call("PUT", `/api/users/${id}/role`, { isAdmin }, token);
const canUseAdminRoute = async (token) => (await call("GET", "/api/users", undefined, token)).status;

// ── Nobody becomes admin by email or by asking ──────────────────────────────

test("security: the admin email in other capitals grants nothing (the reproduced takeover)", async () => {
  await makeAdmin(ADMIN_EMAIL);
  for (const email of ["Admin@Example.com", "ADMIN@EXAMPLE.COM"]) {
    const u = await signUp(email);
    assert.equal(u.isAdmin, false, email);
    assert.equal((await login(email)).body.isAdmin, false, email);
    assert.equal(await canUseAdminRoute(u.token), 403, email);
  }
});

test("security: ADMIN_EMAIL grants nothing: sign-up, password login and Google login stay student", async () => {
  const u = await signUp(ADMIN_EMAIL);
  assert.equal(u.isAdmin, false);
  assert.equal((await login(ADMIN_EMAIL)).body.isAdmin, false);
  const g = await call("POST", "/api/auth/google", { idToken: googleToken({ sub: "uid-x", email: ADMIN_EMAIL }) });
  assert.equal(g.status, 200);
  assert.equal(g.body.isAdmin, false);
  assert.equal(await canUseAdminRoute(g.body.token), 403);
});

test("security: a new Google account for the admin email is a student", async () => {
  const g = await call("POST", "/api/auth/google", { idToken: googleToken({ sub: "uid-new", email: ADMIN_EMAIL }) });
  assert.equal(g.status, 200);
  assert.equal(g.body.isAdmin, false);
  assert.equal(await canUseAdminRoute(g.body.token), 403);
});

test("security: isAdmin sent in sign-up or profile update is ignored", async () => {
  const u = await signUp("a@example.com", { isAdmin: true });
  assert.equal(u.isAdmin, false);
  const res = await call("PUT", "/api/users/me/profile", { name: "y", isAdmin: true }, u.token);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.isAdmin, false);
  assert.equal(await canUseAdminRoute(u.token), 403);
});

test("a stored admin stays admin through password and Google logins", async () => {
  await makeAdmin("boss@example.com");
  assert.equal((await login("boss@example.com")).body.isAdmin, true);
  const g = await call("POST", "/api/auth/google", { idToken: googleToken({ sub: "uid-boss", email: "boss@example.com" }) });
  assert.equal(g.body.isAdmin, true);
  assert.equal(await canUseAdminRoute(g.body.token), 200);
});

// ── Changing roles ──────────────────────────────────────────────────────────

test("an admin promotes and demotes; it takes effect on the user's existing session", async () => {
  const admin = await makeAdmin("boss@example.com");
  const student = await googleUp("s@example.com");
  assert.equal(await canUseAdminRoute(student.token), 403);

  const up = await setRole(student.id, true, admin.token);
  assert.equal(up.status, 200);
  assert.equal(up.body.data.isAdmin, true);
  assert.equal(up.body.data.password, undefined);
  assert.equal(await canUseAdminRoute(student.token), 200);
  assert.equal((await googleUp("s@example.com")).token.length > 0, true);
  assert.equal((await call("GET", "/api/auth/me", undefined, student.token)).body.isAdmin, true);

  const down = await setRole(student.id, false, admin.token);
  assert.equal(down.status, 200);
  assert.equal(await canUseAdminRoute(student.token), 403);
});

test("every role change records who made it and when", async () => {
  const admin = await makeAdmin("boss@example.com");
  const student = await googleUp("s@example.com");
  const before = Date.now();
  assert.equal((await setRole(student.id, true, admin.token)).status, 200);
  const stored = await collections.users.findOne({ _id: new ObjectId(student.id) });
  assert.equal(String(stored.roleChangedBy), admin.id);
  assert.ok(stored.roleChangedAt.getTime() >= before - 1000 && stored.roleChangedAt.getTime() <= Date.now());
  // A refused change records nothing.
  const other = await signUp("t@example.com");
  assert.equal((await setRole(other.id, true, student.token.replace(/.$/, "x"))).status, 401);
  assert.equal((await collections.users.findOne({ _id: new ObjectId(other.id) })).roleChangedBy, undefined);
});

test("security: only admins can change roles", async () => {
  const student = await signUp("s@example.com");
  const other = await signUp("o@example.com");
  assert.equal((await setRole(student.id, true)).status, 401);
  assert.equal((await setRole(student.id, true, "not-a-jwt")).status, 401);
  assert.equal((await setRole(student.id, true, student.token)).status, 403);
  assert.equal((await setRole(other.id, true, student.token)).status, 403);
  assert.equal(await collections.users.countDocuments({ isAdmin: true }), 0);
});

test("an admin cannot change their own role, so the last admin cannot lock everyone out", async () => {
  const admin = await makeAdmin("boss@example.com");
  const res = await setRole(admin.id, false, admin.token);
  assert.equal(res.status, 400);
  assert.equal(await canUseAdminRoute(admin.token), 200);
});

test("security: hostile input is refused and nothing else on the user changes", async () => {
  const admin = await makeAdmin("boss@example.com");
  const student = await googleUp("s@example.com");
  const original = await collections.users.findOne({ _id: new ObjectId(student.id) });

  for (const isAdmin of ["true", 1, null, { $ne: null }, undefined]) {
    const res = await call("PUT", `/api/users/${student.id}/role`, { isAdmin }, admin.token);
    assert.equal(res.status, 400, JSON.stringify(isAdmin));
  }
  for (const id of ["not-an-id", "{\"$ne\":null}"]) {
    assert.equal((await setRole(encodeURIComponent(id), true, admin.token)).status, 400, id);
  }
  assert.equal((await setRole(new ObjectId().toString(), true, admin.token)).status, 404);

  const res = await call(
    "PUT",
    `/api/users/${student.id}/role`,
    { isAdmin: true, email: "hijack@example.com", password: "x", name: "z" },
    admin.token,
  );
  assert.equal(res.status, 200);
  const stored = await collections.users.findOne({ _id: new ObjectId(student.id) });
  assert.equal(stored.email, "s@example.com");
  assert.equal(stored.name, original.name);
  assert.equal(stored.password, undefined, "no password was set");
});

test("security: nobody can remove the owner's admin role, and no request can make an owner", async () => {
  const owner = await makeAdmin("owner@example.com");
  await collections.users.updateOne({ _id: new ObjectId(owner.id) }, { $set: { isOwner: true } });
  const admin = await makeAdmin("boss@example.com");

  const res = await setRole(owner.id, false, admin.token);
  assert.equal(res.status, 403);
  assert.match(res.body.message, /owner/);
  assert.equal(await canUseAdminRoute(owner.token), 200);
  // The owner can still demote other admins.
  assert.equal((await setRole(admin.id, false, owner.token)).status, 200);

  // isOwner sent anywhere is ignored.
  const s = await signUp("s@example.com", { isOwner: true });
  await call("PUT", "/api/users/me/profile", { isOwner: true, name: "S" }, s.token);
  const g = await googleUp("g@example.com");
  await call("PUT", `/api/users/${g.id}/role`, { isAdmin: true, isOwner: true }, owner.token);
  assert.equal(await collections.users.countDocuments({ isOwner: true }), 1);
});

test("security: only Google sign-in accounts can be made admin; anyone can be demoted", async () => {
  const admin = await makeAdmin("boss@example.com");
  const password = await signUp("p@example.com");
  const res = await setRole(password.id, true, admin.token);
  assert.equal(res.status, 400);
  assert.match(res.body.message, /Google/);
  assert.equal((await collections.users.findOne({ _id: new ObjectId(password.id) })).isAdmin, false);
  assert.equal(await canUseAdminRoute(password.token), 403);

  // A password account that is already admin (from before this rule) can still be demoted.
  const old = await makeAdmin("old-admin@example.com");
  assert.equal((await setRole(old.id, false, admin.token)).status, 200);
  assert.equal(await canUseAdminRoute(old.token), 403);
});

// ── Performance ─────────────────────────────────────────────────────────────

test("performance: 50 role changes take under 1.5s with at most 2 DB calls each", async (t) => {
  const admin = await makeAdmin("boss@example.com");
  const student = await googleUp("s@example.com");
  const queries = srv.countUserQueries(t);

  const runs = 50;
  const start = performance.now();
  for (let i = 0; i < runs; i++) {
    assert.equal((await setRole(student.id, i % 2 === 0, admin.token)).status, 200);
  }
  const ms = performance.now() - start;

  assert.ok(ms < 1500, `took ${ms.toFixed(0)}ms`);
  assert.ok(queries.n / runs <= 2, `${queries.n / runs} DB calls per role change`);
});
