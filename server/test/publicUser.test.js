// Unit test: what of a user record may leave the server. No database.
process.env.JWT_SECRET = "unit-test-secret";
process.env.MONGODB_URI = "mongodb://127.0.0.1:1"; // never connected; keeps .env's live database out
const test = require("node:test");
const assert = require("node:assert/strict");
const { publicUser } = require("../middleware/auth");

test("publicUser drops the password hash, reset code and login counters, keeps the rest", () => {
  const user = {
    _id: "u1", name: "A", email: "a@example.com", isAdmin: false, tokenVersion: 2,
    password: "$2b$10$hash", resetOtp: "123456", resetOtpExpiry: new Date(), resetOtpAttempts: 1,
    loginFails: 3, lastLoginFail: new Date(),
  };
  assert.deepEqual(publicUser(user), { _id: "u1", name: "A", email: "a@example.com", isAdmin: false, tokenVersion: 2 });
  assert.equal(user.password, "$2b$10$hash", "the stored record is not changed");
});
