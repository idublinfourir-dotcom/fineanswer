// Payment start: the payer comes only from the login token, never from the
// request body. Real server, throwaway mongod; the SSLCommerz gateway is faked.
const { test, before, after, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const axios = require("axios");
const { startTestServer } = require("./testServer");

let srv, gateway, alice, bob;
before(async () => {
  srv = await startTestServer(mock);
});
after(() => srv?.stop());

beforeEach(async () => {
  await srv.collections.users.deleteMany({});
  await srv.collections.payment.deleteMany({});
  gateway = mock.method(axios, "post", async () => ({ data: { status: "SUCCESS", GatewayPageURL: "https://gateway.test/pay", sessionkey: "k" } }));
  const signUp = async (email) => (await srv.call("POST", "/api/users", { name: "x", email, password: "secret123" })).body;
  alice = await signUp("alice@example.com");
  bob = await signUp("bob@example.com");
});

const pay = (body, token) => srv.call("POST", "/api/create-payment", { amount: 500, purpose: "Fee", ...body }, token);
const lastPayment = () => srv.collections.payment.findOne({}, { sort: { _id: -1 } });

test("a signed-in payment is filed under the payer; a guest payment under nobody", async () => {
  const res = await pay({}, alice.token);
  assert.equal(res.status, 200);
  assert.equal(res.body.GatewayPageURL, "https://gateway.test/pay");
  assert.equal((await lastPayment()).userId, alice.data._id);
  assert.equal(gateway.mock.callCount(), 1, "only the fake gateway was called");

  assert.equal((await pay({})).status, 200);
  assert.equal((await lastPayment()).userId, null);
});

test("security: a userId in the body is ignored, for guests and signed-in users", async () => {
  await pay({ userId: bob.data._id });
  assert.equal((await lastPayment()).userId, null, "guest cannot file a payment under Bob");
  await pay({ userId: bob.data._id }, alice.token);
  assert.equal((await lastPayment()).userId, alice.data._id, "Alice cannot file a payment under Bob");
  await pay({ userId: bob.data._id }, "not-a-real-token");
  assert.equal((await lastPayment()).userId, null, "a bad token counts as a guest");
});

test("performance: starting a payment takes 1 user lookup, under 300 ms", async (t) => {
  const counter = srv.countUserQueries(t);
  const t0 = performance.now();
  assert.equal((await pay({}, alice.token)).status, 200);
  assert.ok(performance.now() - t0 < 300);
  assert.ok(counter.n <= 1, `${counter.n} user calls`);
});
