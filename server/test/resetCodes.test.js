// Password-reset codes: at most one new code a minute, 5 guesses per code,
// and a failed email never blocks the retry. Real server, throwaway mongod,
// fake mailer.
const { test, before, after, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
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
  srv.mail.mock.mockImplementation(async () => ({}));
  await srv.collections.users.insertOne({
    name: "S",
    email: EMAIL,
    password: await require("bcryptjs").hash("original1", 4),
    authProvider: "email",
    isAdmin: false,
  });
});

const requestReset = (email = EMAIL) => srv.call("POST", "/api/auth/forgot-password", { email });
const reset = (otp, newPassword = "new-pass1") =>
  srv.call("POST", "/api/auth/reset-password", { email: EMAIL, otp, newPassword });
const login = (password) => srv.call("POST", "/api/auth/login", { email: EMAIL, password });
const storedUser = () => srv.collections.users.findOne({ email: EMAIL });
const wrongFor = (otp) => (otp === "111111" ? "222222" : "111111");

test("a pending reset code is never sent back to the browser", async () => {
  await srv.collections.users.insertOne({
    name: "Adm", email: "adm@example.com", authProvider: "email", isAdmin: true,
    password: await require("bcryptjs").hash("adminpass1", 4),
  });
  assert.equal((await requestReset()).status, 200);
  const code = srv.lastCode(EMAIL);
  assert.match(code, /^\d{6}$/);

  const student = await login("original1");
  const admin = (await srv.call("POST", "/api/auth/login", { email: "adm@example.com", password: "adminpass1" })).body.token;
  const id = student.body.data._id;
  const replies = {
    login: student,
    me: await srv.call("GET", "/api/auth/me", undefined, student.body.token),
    profile: await srv.call("PUT", "/api/users/me/profile", { city: "Dublin" }, student.body.token),
    userList: await srv.call("GET", "/api/users", undefined, admin),
    role: await srv.call("PUT", `/api/users/${id}/role`, { isAdmin: false }, admin),
    googleLink: await srv.call("POST", "/api/auth/google", { idToken: googleToken({ sub: "g-s", email: EMAIL }) }),
  };
  for (const [name, res] of Object.entries(replies)) {
    assert.equal(res.status, 200, name);
    const body = JSON.stringify(res.body);
    assert.ok(!body.includes(code), `${name} leaks the reset code`);
    assert.ok(!body.includes("resetOtp") && !body.includes('"password"'), `${name} leaks reset or password fields`);
  }
});

test("the reset flow works with the emailed code, which is then cleared", async () => {
  assert.equal((await requestReset()).status, 200);
  assert.equal(srv.mail.mock.callCount(), 1);
  assert.equal((await reset(srv.lastCode(EMAIL))).status, 200);
  assert.equal((await login("new-pass1")).status, 200);
  const user = await storedUser();
  assert.equal(user.resetOtp, undefined);
  assert.equal(user.resetOtpAttempts, undefined);
});

test("security: one new code per minute, and a new code restores the guesses", async () => {
  await requestReset();
  const first = (await storedUser()).resetOtp;
  for (let i = 0; i < 5; i++) assert.equal((await reset(wrongFor(first))).status, 400);

  // Within the minute: same reply, but no new code and no second email.
  const again = await requestReset();
  assert.equal(again.status, 200);
  assert.equal((await storedUser()).resetOtp, first);
  assert.equal(srv.mail.mock.callCount(), 1);
  assert.equal((await reset(first)).status, 400, "the spent code stays dead");

  // A minute later a fresh code is issued with a fresh count.
  await srv.collections.users.updateOne(
    { email: EMAIL },
    { $set: { resetOtpExpiry: new Date(Date.now() + 9 * 60 * 1000 - 1000) } },
  );
  await requestReset();
  assert.equal(srv.mail.mock.callCount(), 2);
  const user = await storedUser();
  assert.equal(user.resetOtpAttempts, 0);
  assert.equal((await reset(user.resetOtp)).status, 200);
});

test("a failed email clears the code, so the user can ask again straight away", async () => {
  srv.mail.mock.mockImplementationOnce(async () => {
    throw new Error("smtp down");
  });
  assert.equal((await requestReset()).status, 500);
  assert.equal((await storedUser()).resetOtp, undefined);

  assert.equal((await requestReset()).status, 200);
  assert.equal(srv.mail.mock.callCount(), 2);
  assert.equal((await reset(srv.lastCode(EMAIL))).status, 200);
});

test("security: parallel guesses can't go past the limit", async () => {
  await requestReset();
  const { resetOtp } = await storedUser();
  await Promise.all(Array.from({ length: 30 }, () => reset(wrongFor(resetOtp))));
  assert.equal((await storedUser()).resetOtpAttempts, 5);
  assert.equal((await reset(resetOtp)).status, 400);
});

test("security: unknown and Google accounts get no code; query objects are refused", async () => {
  await srv.collections.users.insertOne({ name: "G", email: "g@example.com", authProvider: "google", googleId: "uid-g" });
  assert.equal((await requestReset("nobody@example.com")).status, 200);
  assert.equal((await requestReset("g@example.com")).body.googleAccount, true);
  assert.equal(srv.mail.mock.callCount(), 0);

  for (const body of [{ email: { $ne: null } }, { email: { $gt: "" } }]) {
    assert.equal((await srv.call("POST", "/api/auth/forgot-password", body)).status, 400);
  }
  assert.equal(srv.mail.mock.callCount(), 0);
});

test("performance: 50 code requests in a burst send 1 email, 2 DB calls each, under 1s", async (t) => {
  const queries = srv.countUserQueries(t);
  const runs = 50;
  const start = performance.now();
  for (let i = 0; i < runs; i++) assert.equal((await requestReset()).status, 200);
  const ms = performance.now() - start;
  assert.equal(srv.mail.mock.callCount(), 1);
  assert.ok(queries.n / runs <= 2, `${queries.n / runs} DB calls per request`);
  assert.ok(ms < 1000, `took ${ms.toFixed(0)}ms`);
});
