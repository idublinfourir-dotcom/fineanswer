// Logins end when the password changes: every token carries the user's
// tokenVersion, and a password reset bumps it. Real server, throwaway mongod,
// fake mailer.
const { test, before, after, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { ObjectId } = require("mongodb");
const { googleToken, startTestServer } = require("./testServer");

let srv;

before(async () => {
  srv = await startTestServer(mock);
});

after(() => srv?.stop());

beforeEach(async () => {
  await srv.collections.users.deleteMany({});
  srv.mail.mock.resetCalls();
});

const EMAIL = "s@example.com";
const signUpAndLogin = async () => {
  // Inserted directly so these tests don't depend on how sign-up works.
  await srv.collections.users.insertOne({
    name: "S",
    email: EMAIL,
    password: await require("bcryptjs").hash("original1", 4),
    authProvider: "email",
    isAdmin: false,
  });
  const res = await srv.call("POST", "/api/auth/login", { email: EMAIL, password: "original1" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.token;
};
const me = (token) => srv.call("GET", "/api/auth/me", undefined, token);
const resetPassword = async (newPassword) => {
  assert.equal((await srv.call("POST", "/api/auth/forgot-password", { email: EMAIL })).status, 200);
  const res = await srv.call("POST", "/api/auth/reset-password", {
    email: EMAIL,
    otp: srv.lastCode(EMAIL),
    newPassword,
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
};

test("security: a password reset ends every existing login", async () => {
  const laptop = await signUpAndLogin();
  const phone = (await srv.call("POST", "/api/auth/login", { email: EMAIL, password: "original1" })).body.token;
  assert.equal((await me(laptop)).status, 200);

  await resetPassword("new-pass1");

  assert.equal((await me(laptop)).status, 401);
  assert.equal((await me(phone)).status, 401);
  const fresh = await srv.call("POST", "/api/auth/login", { email: EMAIL, password: "new-pass1" });
  assert.equal((await me(fresh.body.token)).status, 200);
});

test("security: the shared token check (also used by payments) refuses an old login", async () => {
  const { userFromToken } = require("../middleware/auth");
  const token = await signUpAndLogin();
  assert.ok(await userFromToken(token));
  await resetPassword("new-pass1");
  assert.equal(await userFromToken(token), null);
});

test("tokens issued before versions existed keep working until a reset", async () => {
  await signUpAndLogin();
  const { _id } = await srv.collections.users.findOne({ email: EMAIL });
  const old = jwt.sign({ userId: _id.toString() }, process.env.JWT_SECRET, { expiresIn: "30d" });
  assert.equal((await me(old)).status, 200);
  await resetPassword("new-pass1");
  assert.equal((await me(old)).status, 401);
});

test("sign-up and Google login hand out tokens that work", async () => {
  const res = await srv.call("POST", "/api/users", { name: "N", email: "n@example.com", password: "secret123" });
  assert.equal(res.status, 201);
  assert.equal((await me(res.body.token)).status, 200);
  const g = await srv.call("POST", "/api/auth/google", { idToken: googleToken({ sub: "uid-g", email: "g@example.com" }) });
  assert.equal(g.status, 200);
  assert.equal((await me(g.body.token)).status, 200);
});

test("security: forged or malformed tokens are refused, never a server error", async () => {
  await signUpAndLogin();
  const { _id } = await srv.collections.users.findOne({ email: EMAIL });
  const sign = (claims, secret = process.env.JWT_SECRET) => jwt.sign(claims, secret);
  for (const token of [
    sign({ userId: _id.toString(), v: 1 }), // version from the future
    sign({ userId: _id.toString(), v: 0 }, "some-other-secret"),
    sign({ userId: "not-an-id", v: 0 }),
    sign({ userId: { $ne: null }, v: 0 }),
    sign({ v: 0 }),
    sign({ userId: new ObjectId().toString(), v: 0 }), // no such user
    "garbage",
  ]) {
    assert.equal((await me(token)).status, 401, token);
  }
});

test("performance: checking a login is still 1 DB call, 50 checks under 1s", async (t) => {
  const token = await signUpAndLogin();
  const queries = srv.countUserQueries(t);
  const runs = 50;
  const start = performance.now();
  for (let i = 0; i < runs; i++) assert.equal((await me(token)).status, 200);
  const ms = performance.now() - start;
  assert.equal(queries.n / runs, 1, `${queries.n / runs} DB calls per check`);
  assert.ok(ms < 1000, `took ${ms.toFixed(0)}ms`);
});

test("the owner's Google sign-in logs out whoever signed up with their email first", async () => {
  const squatter = (await srv.call("POST", "/api/users", { name: "Sq", email: "owner@example.com", password: "squat123" })).body;
  const google = await srv.call("POST", "/api/auth/google", { idToken: googleToken({ sub: "g-owner", email: "owner@example.com" }) });
  assert.equal(google.status, 200);
  assert.equal(google.body.data._id, squatter.data._id, "same account, now linked to Google");
  assert.equal((await srv.call("GET", "/api/auth/me", undefined, squatter.token)).status, 401, "squatter is logged out");
  assert.equal((await srv.call("GET", "/api/auth/me", undefined, google.body.token)).status, 200, "owner's new login works");
  // A later Google sign-in (already linked) does not log the owner out again.
  const again = await srv.call("POST", "/api/auth/google", { idToken: googleToken({ sub: "g-owner", email: "owner@example.com" }) });
  assert.equal((await srv.call("GET", "/api/auth/me", undefined, google.body.token)).status, 200);
  assert.equal((await srv.call("GET", "/api/auth/me", undefined, again.body.token)).status, 200);
});
