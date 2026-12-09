// Disabling an account: no sign-in of any kind, existing logins stop at once,
// and only admins can do it (never to themselves or the owner).
// Real server, throwaway mongod, fake mailer and Google keys.
const { test, before, after, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const { startTestServer, googleToken } = require("./testServer");

let srv, admin, student;
before(async () => {
  srv = await startTestServer(mock);
});
after(() => srv?.stop());

const signUp = async (email) => (await srv.call("POST", "/api/users", { name: "x", email, password: "secret123" })).body;
const setStatus = (id, disabled, token) => srv.call("PUT", `/api/users/${id}/status`, { disabled }, token);
const me = (token) => srv.call("GET", "/api/auth/me", undefined, token);
const login = (email) => srv.call("POST", "/api/auth/login", { email, password: "secret123" });

beforeEach(async () => {
  await srv.collections.users.deleteMany({});
  srv.mail.mock.resetCalls();
  admin = await signUp("boss@example.com");
  await srv.collections.users.updateOne({ email: "boss@example.com" }, { $set: { isAdmin: true } });
  student = await signUp("s@example.com");
});

test("a disabled student is signed out everywhere and cannot sign in again until enabled", async () => {
  assert.equal((await me(student.token)).status, 200);
  const off = await setStatus(student.data._id, true, admin.token);
  assert.equal(off.status, 200);
  assert.equal(off.body.data.disabled, true);

  assert.equal((await me(student.token)).status, 401, "existing login stops at once");
  const pw = await login("s@example.com");
  assert.equal(pw.status, 403);
  assert.match(pw.body.message, /disabled/);
  assert.equal((await srv.call("POST", "/api/auth/forgot-password", { email: "s@example.com" })).status, 200);
  assert.equal(srv.mail.mock.callCount(), 0, "no reset code for a disabled account");
  const g = await srv.call("POST", "/api/auth/google", { idToken: googleToken({ sub: "g-s", email: "s@example.com" }) });
  assert.equal(g.status, 403, "Google cannot take over a disabled account either");

  assert.equal((await setStatus(student.data._id, false, admin.token)).status, 200);
  assert.equal((await login("s@example.com")).status, 200);
  assert.equal((await me(student.token)).status, 401, "a login from before the disable stays dead");
  const stored = await srv.collections.users.findOne({ email: "s@example.com" });
  assert.equal(String(stored.statusChangedBy), admin.data._id);
});

test("a disabled Google account cannot sign in with Google", async () => {
  const g = await srv.call("POST", "/api/auth/google", { idToken: googleToken({ sub: "g-1", email: "g@example.com" }) });
  assert.equal((await setStatus(g.body.data._id, true, admin.token)).status, 200);
  const again = await srv.call("POST", "/api/auth/google", { idToken: googleToken({ sub: "g-1", email: "g@example.com" }) });
  assert.equal(again.status, 403);
});

test("security: only admins disable, never themselves or the owner; bad input refused", async () => {
  assert.equal((await setStatus(student.data._id, true)).status, 401);
  assert.equal((await setStatus(admin.data._id, true, student.token)).status, 403);
  assert.equal((await setStatus(admin.data._id, true, admin.token)).status, 400, "not yourself");

  const owner = await signUp("owner@example.com");
  await srv.collections.users.updateOne({ email: "owner@example.com" }, { $set: { isAdmin: true, isOwner: true } });
  const res = await setStatus(owner.data._id, true, admin.token);
  assert.equal(res.status, 403);
  assert.equal((await me(owner.token)).status, 200);

  for (const disabled of ["true", 1, null, { a: 1 }]) {
    assert.equal((await srv.call("PUT", `/api/users/${student.data._id}/status`, { disabled }, admin.token)).status, 400);
  }
  assert.equal((await setStatus("not-an-id", true, admin.token)).status, 400);
  assert.equal((await setStatus(new ObjectId().toString(), true, admin.token)).status, 404);

  // Nobody can disable or enable themselves through other routes.
  await srv.call("PUT", "/api/users/me/profile", { disabled: true }, student.token);
  await srv.call("POST", "/api/users", { name: "n", email: "n@example.com", password: "secret123", disabled: true });
  assert.equal(await srv.collections.users.countDocuments({ disabled: true }), 0);
});

test("performance: a status change costs 2 user calls; a disabled login check costs 1", async (t) => {
  const counter = srv.countUserQueries(t);
  const t0 = performance.now();
  assert.equal((await setStatus(student.data._id, true, admin.token)).status, 200);
  assert.ok(performance.now() - t0 < 300);
  assert.ok(counter.n <= 2, `${counter.n} calls`);
  counter.n = 0;
  assert.equal((await me(student.token)).status, 401);
  assert.equal(counter.n, 1);
});
