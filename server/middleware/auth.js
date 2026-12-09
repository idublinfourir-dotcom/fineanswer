const { ObjectId } = require("mongodb");
const jwt = require("jsonwebtoken");
const { collections } = require("../config/db");

// No fallback and no placeholder: with a known secret anyone can forge a login.
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || ["your-secret-key-change-this-in-production", "your_jwt_secret"].includes(JWT_SECRET)) {
  throw new Error("JWT_SECRET must be set to a long random value");
}

// The one place login tokens are made and checked. "v" is the user's
// tokenVersion: a password reset bumps it, which ends every older login.
// A missing claim or field counts as 0, so tokens issued before this keep
// working until the user's next reset.
const signToken = (user) =>
  jwt.sign({ userId: user._id.toString(), v: user.tokenVersion || 0 }, JWT_SECRET, {
    expiresIn: "30d",
  });

// What the browser may see of a user: never the password hash or a pending
// reset code (with the code, a stolen login could set a new password), nor
// the wrong-password counters.
const publicUser = ({
  password, resetOtp, resetOtpExpiry, resetOtpAttempts, loginFails, lastLoginFail, ...rest
}) => rest;

// Returns the user for a valid, current token, otherwise null.
const userFromToken = async (token) => {
  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
  if (typeof decoded.userId !== "string" || !ObjectId.isValid(decoded.userId)) return null;
  const user = await collections.users.findOne({ _id: new ObjectId(decoded.userId) });
  // A disabled account has no working login, whatever token it holds.
  return user && !user.disabled && (decoded.v || 0) === (user.tokenVersion || 0) ? user : null;
};

// Wraps async route handlers so rejected promises pass to Express error handler
const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// Verifies JWT and attaches req.user
const authenticateToken = async (req, res, next) => {
  try {
    if (!collections.users) {
      return res.status(503).json({
        success: false,
        message: "Database connection not established. Please try again.",
      });
    }

    const authHeader = req.headers["authorization"];
    const token = authHeader && authHeader.split(" ")[1];

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Access denied. No token provided.",
      });
    }

    const user = await userFromToken(token);
    if (!user) {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired token.",
      });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token.",
    });
  }
};

// Must be used after authenticateToken
const requireAdmin = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Authentication required.",
    });
  }
  if (!req.user.isAdmin) {
    return res.status(403).json({
      success: false,
      message: "Access denied. Admin privileges required.",
    });
  }
  if (req.method !== "GET") {
    // Every admin change is logged: who, what and the result, never the request
    // body. The entry is written before the reply goes out, because a
    // serverless function may stop as soon as the reply is sent.
    const reply = res.json.bind(res);
    res.json = (body) => {
      collections.adminLog
        .insertOne({
          at: new Date(),
          adminId: req.user._id,
          adminEmail: req.user.email,
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
        })
        .catch((err) => console.error("[AdminLog] not written:", err.message))
        .then(() => reply(body))
        .catch(next); // e.g. a second reply: to the error handler, as before
      return res;
    };
  }
  next();
};

module.exports = { asyncHandler, authenticateToken, publicUser, requireAdmin, signToken, userFromToken };
