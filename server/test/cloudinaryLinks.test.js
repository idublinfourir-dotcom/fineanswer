// Unit tests for services/cloudinary.js: which links count as ours, how private
// links are normalised, and what gets signed. No database, no network.
const { test } = require("node:test");
const assert = require("node:assert/strict");
process.env.CLOUDINARY_CLOUD_NAME = "test-cloud";
const cloudinary = require("cloudinary").v2;
const { ourUpload, privateFileUrl, privateParts, signUpload } = require("../services/cloudinary");

const U = "5f0c3a9b8d1e2f3a4b5c6d7e";
const P = `https://res.cloudinary.com/test-cloud/raw/authenticated`;

test("ourUpload: public uploads pass as they are, private ones lose their signature", () => {
  const table = [
    ["https://res.cloudinary.com/test-cloud/raw/upload/v1/cv.pdf", "https://res.cloudinary.com/test-cloud/raw/upload/v1/cv.pdf"],
    ["https://res.cloudinary.com/test-cloud/image/upload/v1/x.jpg", "https://res.cloudinary.com/test-cloud/image/upload/v1/x.jpg"],
    [`${P}/s--AbCd1234--/v17/documents/${U}/f-1`, `${P}/v17/documents/${U}/f-1`],
    [`${P}/v17/documents/${U}/f-1.pdf`, `${P}/v17/documents/${U}/f-1.pdf`],
    [`${P}/v17/documents/${U}/f-1?x=1`, null],
    [`${P}/v17/documents/${U}/a/b`, null],
    [`${P}/v17/documents/${U}/..%2fx`, null],
    [`${P}/documents/${U}/f-1`, null], // no version
    [`${P}/s--bad--/v17/documents/${U}/f-1`, null],
    ["https://res.cloudinary.com/test-cloud/raw/private/v1/x", null],
    ["https://res.cloudinary.com/test-cloud/image/fetch/https://evil.example/x", null],
    ["http://res.cloudinary.com/test-cloud/raw/upload/v1/cv.pdf", null],
    ["not a url", null],
    [undefined, null],
    [42, null],
  ];
  for (const [input, want] of table) assert.equal(ourUpload(input), want, String(input));
});

test("privateParts: owner, file and version of a normalised private link only", () => {
  assert.deepEqual(privateParts(`${P}/v17/documents/${U}/f-1`), { version: "17", publicId: `documents/${U}/f-1`, ownerId: U });
  assert.equal(privateParts("https://res.cloudinary.com/test-cloud/raw/upload/v1/cv.pdf"), null);
  assert.equal(privateParts(`https://res.cloudinary.com/other/raw/authenticated/v17/documents/${U}/f-1`), null);
  assert.equal(privateParts(null), null);
});

test("signing is off without both key and secret, and signs exactly the chosen params", () => {
  delete process.env.CLOUDINARY_API_KEY;
  process.env.CLOUDINARY_API_SECRET = "s3cret";
  assert.equal(signUpload({ type: "authenticated" }), null);
  assert.equal(privateFileUrl({ publicId: `documents/${U}/f-1`, version: "17" }), null);

  process.env.CLOUDINARY_API_KEY = "k1";
  const s = signUpload({ type: "authenticated", public_id: "documents/x/y" });
  assert.deepEqual(Object.keys(s.params).sort(), ["public_id", "timestamp", "type"]);
  assert.equal(s.signature, cloudinary.utils.api_sign_request(s.params, "s3cret"));
  assert.equal(s.apiKey, "k1");
  assert.ok(!JSON.stringify(s).includes("s3cret"));

  const url = privateFileUrl({ publicId: `documents/${U}/f-1`, version: "17" });
  assert.match(url, new RegExp(`^${P}/s--[A-Za-z0-9_-]{8}--/v17/documents/${U}/f-1$`));
  assert.equal(ourUpload(url), `${P}/v17/documents/${U}/f-1`, "a signed link normalises back to the stored one");
});
