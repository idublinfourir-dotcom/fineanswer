// Cloudinary links and signatures. The API key and secret live only on the
// server (CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET). Until both are set,
// nothing is signed and the browser keeps using the open upload preset.
const cloudinary = require("cloudinary").v2;

const CLOUDINARY_CLOUD_NAME = process.env.CLOUDINARY_CLOUD_NAME || "dib18vtw0";
const HOST = "https://res.cloudinary.com";
const PRIVATE_PREFIX = `/${CLOUDINARY_CLOUD_NAME}/raw/authenticated/`;
// [s--signature--/]v<version>/documents/<user id>/<file id>
const PRIVATE_PATH = /^(?:s--[A-Za-z0-9_-]{8,32}--\/)?v(\d+)\/(documents\/([0-9a-f]{24})\/[A-Za-z0-9_-]+(?:\.[A-Za-z0-9]+)?)$/;

const keys = () =>
  process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET
    ? { api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET }
    : null;

// Signs upload parameters the server chose (the browser sends exactly these),
// with the current time added. null when signing isn't set up.
const signUpload = (chosen = {}) => {
  const k = keys();
  const params = { ...chosen, timestamp: Math.round(Date.now() / 1000) };
  return k && {
    cloudName: CLOUDINARY_CLOUD_NAME,
    apiKey: k.api_key,
    params,
    signature: cloudinary.utils.api_sign_request(params, k.api_secret),
  };
};

// A private document link (normalised, unsigned) split into its parts, else null.
const privateParts = (href) => {
  const m = typeof href === "string" && href.startsWith(HOST + PRIVATE_PREFIX)
    ? PRIVATE_PATH.exec(href.slice((HOST + PRIVATE_PREFIX).length))
    : null;
  return m && { version: m[1], publicId: m[2], ownerId: m[3] };
};

// Returns the normalised link if it is one of our uploads, otherwise null.
// Public uploads (/raw/upload/, /image/upload/) are returned as they are;
// Cloudinary "fetch" links relay a remote site, so the account alone is not
// enough. Private documents (/raw/authenticated/) come back without their
// signature, so a stored or shared link opens nothing by itself.
const ourUpload = (url) => {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port || u.hostname !== "res.cloudinary.com") return null;
  if (
    u.pathname.startsWith(`/${CLOUDINARY_CLOUD_NAME}/raw/upload/`) ||
    u.pathname.startsWith(`/${CLOUDINARY_CLOUD_NAME}/image/upload/`)
  ) {
    return u.href;
  }
  const m = u.pathname.startsWith(PRIVATE_PREFIX) && !u.search && !u.hash
    ? PRIVATE_PATH.exec(u.pathname.slice(PRIVATE_PREFIX.length))
    : null;
  return m ? `${HOST}${PRIVATE_PREFIX}v${m[1]}/${m[2]}` : null;
};

// A signed link the server uses to fetch a private document. Never sent to a browser.
const privateFileUrl = ({ publicId, version }) => {
  const k = keys();
  return k && cloudinary.url(publicId, {
    cloud_name: CLOUDINARY_CLOUD_NAME,
    resource_type: "raw",
    type: "authenticated",
    version,
    sign_url: true,
    secure: true,
    urlAnalytics: false, // no SDK tracking parameter on the link
    ...k,
  });
};

module.exports = { CLOUDINARY_CLOUD_NAME, ourUpload, privateFileUrl, privateParts, signUpload };
