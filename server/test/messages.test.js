// Dashboard "Send a Message": signed-in users only, one message a minute,
// and nothing from the form becomes markup in the team's email.
// Real server, throwaway mongod, fake mailer.
const { test, before, after, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const { startTestServer } = require("./testServer");

let srv, token;
before(async () => {
  srv = await startTestServer(mock);
});
after(() => srv?.stop());

beforeEach(async () => {
  await srv.collections.users.deleteMany({});
  srv.mail.mock.resetCalls();
  srv.mail.mock.mockImplementation(async () => ({}));
  token = (await srv.call("POST", "/api/users", { name: "S", email: "s@example.com", password: "secret123" })).body.token;
});

const FORM = { name: "Sam", email: "sam@example.com", message: "Hello\nthere" };
const send = (body = FORM, t = token) => srv.call("POST", "/api/send-message", body, t);

test("a signed-in user's message reaches the team", async () => {
  const res = await send();
  assert.equal(res.status, 200);
  const mail = srv.mail.mock.calls[0].arguments[0];
  assert.equal(mail.replyTo, "sam@example.com");
  assert.match(mail.html, /Hello<br>there/);
});

test("security: no login, no message", async () => {
  assert.equal((await send(FORM, null)).status, 401);
  assert.equal((await send(FORM, "not-a-token")).status, 401);
  assert.equal(srv.mail.mock.callCount(), 0);
});

test("security: form text arrives as text, never as links or images", async () => {
  const res = await send({
    name: 'Bob <a href="https://evil.example/login">Verify your account</a>',
    email: '"><img/src=x>@evil.example',
    phone: "<b>1</b>",
    lastEducation: "<i>x</i>",
    preferredCountry: "<u>x</u>",
    appointmentDate: "<s>x</s>",
    message: "<img src=https://evil.example/p.png> & 'quotes'",
  });
  assert.equal(res.status, 200);
  const { html } = srv.mail.mock.calls[0].arguments[0];
  assert.doesNotMatch(html.replace(/<\/?(h2|p|strong|br|a href="mailto:[^"<>]*")>|<\/a>/g, ""), /<|>/, "only our own tags remain");
  assert.match(html, /&lt;a href=&quot;https:\/\/evil\.example\/login&quot;&gt;/);
  assert.match(html, /&amp; &#39;quotes&#39;/);
});

test("security: one message a minute per account, and a failed send doesn't count", async () => {
  srv.mail.mock.mockImplementationOnce(async () => { throw new Error("smtp down"); });
  assert.equal((await send()).status, 500);
  assert.equal((await send()).status, 200, "retry right after a failed send");
  assert.equal((await send()).status, 429);
  const results = await Promise.all(Array.from({ length: 10 }, () => send()));
  assert.ok(results.every((r) => r.status === 429));
  assert.equal(srv.mail.mock.callCount(), 2, "one failed and one sent, nothing else");
  // A minute later it opens again.
  await srv.collections.users.updateOne({ email: "s@example.com" }, { $set: { lastMessageAt: new Date(Date.now() - 61_000) } });
  assert.equal((await send()).status, 200);
});

test("performance: a message costs 2 user reads/writes and under 200 ms", async (t) => {
  const counter = srv.countUserQueries(t);
  const t0 = performance.now();
  assert.equal((await send()).status, 200);
  assert.ok(performance.now() - t0 < 200);
  assert.ok(counter.n <= 2, `${counter.n} user calls (login check + claim)`);
});
