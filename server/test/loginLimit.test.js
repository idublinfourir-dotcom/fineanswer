// Password login: 10 wrong tries lock the account's password login for 15
// minutes; a success or a password reset clears it. Real server, throwaway
// mongod, fake mailer and Google keys.
const { test, before, after, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const { startTestServer, googleToken } = require("./testServer");

let srv;
before(async () => {
  srv = await startTestServer(mock);
});
after(() => srv?.stop());

const EMAIL = "s@example.com";
beforeEach(async () => {
  await srv.collections.users.deleteMany({});
  srv.mail.mock.resetCalls();
  await srv.collections.users.insertOne({
    name: "S", email: EMAIL, authProvider: "email", isAdmin: false,
    password: await bcrypt.hash("right-pass1", 4),
  });
});

const login = (password, email = EMAIL) => srv.call("POST", "/api/auth/login", { email, password });
const stored = () => srv.collections.users.findOne({ email: EMAIL });
const wrong = (n) => Promise.all(Array.from({ length: n }, (_, i) => login(`wrong-${i}`)));

test("a few typos then the right password logs in and clears the count", async () => {
  for (const r of await wrong(3)) assert.equal(r.status, 401);
  const ok = await login("right-pass1");
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  const u = await stored();
  assert.equal(u.loginFails, undefined);
  assert.equal(u.lastLoginFail, undefined);
  assert.ok(!("loginFails" in ok.body.data), "counters are not sent to the browser");
});

test("security: 10 wrong passwords lock password login, even the right one", async () => {
  for (let i = 0; i < 10; i++) assert.equal((await login(`wrong-${i}`)).status, 401);
  const locked = await login("right-pass1");
  assert.equal(locked.status, 429);
  assert.match(locked.body.message, /15 minutes/);
});

test("security: 50 parallel guesses get at most 10 password checks", async () => {
  const compare = mock.method(bcrypt, "compare");
  const results = await wrong(50);
  const checked = compare.mock.callCount();
  compare.mock.restore();
  assert.ok(checked <= 10, `${checked} passwords were checked`);
  assert.equal(results.filter((r) => r.status === 401).length, checked);
  assert.equal(results.filter((r) => r.status === 429).length, 50 - checked);
  assert.equal((await login("right-pass1")).status, 429);
});

test("the lock ends 15 minutes after the last wrong try, and old typos are forgotten", async () => {
  await wrong(10);
  await srv.collections.users.updateOne({ email: EMAIL }, { $set: { lastLoginFail: new Date(Date.now() - 16 * 60 * 1000) } });
  assert.equal((await login("wrong-again")).status, 401, "counting starts again from 1");
  assert.equal((await stored()).loginFails, 1);
  assert.equal((await login("right-pass1")).status, 200);
});

test("a password reset lifts the lock", async () => {
  await wrong(10);
  assert.equal((await srv.call("POST", "/api/auth/forgot-password", { email: EMAIL })).status, 200);
  const reset = await srv.call("POST", "/api/auth/reset-password", { email: EMAIL, otp: srv.lastCode(EMAIL), newPassword: "new-pass1" });
  assert.equal(reset.status, 200);
  assert.equal((await login("new-pass1")).status, 200);
});

test("Google sign-in still works while password login is locked", async () => {
  await wrong(10);
  const g = await srv.call("POST", "/api/auth/google", { idToken: googleToken({ sub: "g-s", email: EMAIL }) });
  assert.equal(g.status, 200);
});

test("other answers are unchanged: unknown email, Google-only account, bad input", async () => {
  assert.equal((await login("x", "nobody@example.com")).status, 401);
  await srv.collections.users.insertOne({ name: "G", email: "g@example.com", authProvider: "google", googleId: "g1" });
  const g = await login("x", "g@example.com");
  assert.equal(g.status, 400);
  assert.match(g.body.message, /Google/);
  assert.equal((await srv.call("POST", "/api/auth/login", { email: EMAIL, password: ["right-pass1"] })).status, 400);
  assert.equal((await srv.call("POST", "/api/auth/login", { email: [EMAIL], password: "right-pass1" })).status, 400);
});

test("performance: a login costs 2 user reads/writes and under 300 ms", async (t) => {
  const counter = srv.countUserQueries(t);
  const t0 = performance.now();
  assert.equal((await login("right-pass1")).status, 200);
  assert.ok(performance.now() - t0 < 300);
  assert.ok(counter.n <= 2, `${counter.n} user calls`);
});
