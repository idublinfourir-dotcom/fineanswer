const crypto = require("crypto");
const { pipeline } = require("stream");
const express = require("express");
const axios = require("axios");
const { collections } = require("../config/db");
const { asyncHandler, authenticateToken } = require("../middleware/auth");
const { ourUpload, privateFileUrl, privateParts, signUpload } = require("../services/cloudinary");

const router = express.Router();

const DOC_FIELDS = [
  "passportCopy", "cv", "sop", "englishProficiency",
  "sscCertificate", "hscCertificate", "bachelorsCertificate", "mastersCertificate",
  "sscTranscript", "hscTranscript", "bachelorsTranscript", "mastersTranscript",
  "workExperience", "lors",
];

// The document links in a request, normalised, or null if any is bad. A link
// must be one of our uploads, or "" to clear it (otherwise a student could hand
// the admin any link to click), and a private upload must be in the student's
// own folder.
const documentLinks = (body, userId) => {
  const links = {};
  for (const k of DOC_FIELDS) {
    if (body[k] === undefined || body[k] === "") {
      if (body[k] === "") links[k] = "";
      continue;
    }
    const href = ourUpload(body[k]);
    const own = href && (!privateParts(href) || privateParts(href).ownerId === String(userId));
    if (!own) return null;
    links[k] = href;
  }
  return links;
};
const BAD_LINK = {
  success: false,
  message: "That file link is not one of our uploads. Please upload the file again.",
};

// POST /api/documents/upload-signature - Lets the browser upload one private
// document straight to Cloudinary. Everything signed is chosen here (a new
// file in the student's own folder, private delivery), never by the request.
// 503 until the Cloudinary key and secret are set; the browser then falls
// back to the open preset, as before.
router.post("/upload-signature", authenticateToken, (req, res) => {
  const signed = signUpload({
    public_id: `documents/${req.user._id}/${crypto.randomUUID()}`,
    type: "authenticated",
  });
  if (!signed) {
    return res.status(503).json({ success: false, message: "Private uploads are not set up yet." });
  }
  res.status(200).json({ success: true, ...signed });
});

// GET /api/documents/proxy - Serve a document to a signed-in user
// (must be before /api/documents). Students open only their own documents,
// admins any. Private files are fetched with a link signed here, which never
// reaches the browser.
router.get(
  "/proxy",
  authenticateToken,
  asyncHandler(async (req, res) => {
    const { url, download } = req.query;
    if (!url || typeof url !== "string") {
      return res.status(400).json({ success: false, message: "URL is required" });
    }
    const target = ourUpload(url);
    if (!target) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid document URL" });
    }
    if (!req.user.isAdmin) {
      const docs = await collections.documents.findOne({ userId: req.user._id });
      if (!docs || !DOC_FIELDS.some((k) => docs[k] && (docs[k] === target || docs[k] === url))) {
        return res.status(403).json({ success: false, message: "You can only open your own documents." });
      }
    }
    const priv = privateParts(target);
    const fetchUrl = priv ? privateFileUrl(priv) : target;
    if (!fetchUrl) {
      return res.status(503).json({ success: false, message: "Private documents are not set up yet." });
    }
    let upstream;
    try {
      upstream = await axios.get(fetchUrl, {
        responseType: "stream", // streamed: Vercel caps a buffered reply at 4.5 MB
        maxRedirects: 0, // a redirect could lead anywhere
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          Accept: "application/pdf,*/*",
        },
      });
    } catch (error) {
      return res.status(502).json({
        success: false,
        message: `Failed to fetch document: ${error.message}`,
      });
    }
    res.set("Content-Type", "application/pdf");
    res.set(
      "Content-Disposition",
      download === "1" ? "attachment; filename=document.pdf" : "inline",
    );
    pipeline(upstream.data, res, (err) => err && console.error("[Proxy] stream ended early:", err.message));
  }),
);

// GET /api/documents - Get current user's documents (Protected)
router.get(
  "/",
  authenticateToken,
  asyncHandler(async (req, res) => {
    const docs = await collections.documents.findOne({ userId: req.user._id });
    res.status(200).json({ success: true, data: docs || null });
  }),
);

// POST /api/documents - Upload user documents (Protected)
router.post(
  "/",
  authenticateToken,
  asyncHandler(async (req, res) => {
    const userId = req.user._id;
    const links = documentLinks(req.body, userId);
    if (!links) return res.status(400).json(BAD_LINK);

    const existing = await collections.documents.findOne({ userId });
    if (existing) {
      return res.status(400).json({
        success: false,
        message: "Documents already uploaded. Use PUT to update.",
      });
    }

    const newDoc = {
      userId,
      ...Object.fromEntries(DOC_FIELDS.map((k) => [k, links[k] || ""])),
      validationStatus: "pending",
      feedback: "",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    await collections.documents.insertOne(newDoc);
    res.status(201).json({
      success: true,
      message: "Documents uploaded successfully",
      data: newDoc,
    });
  }),
);

// PUT /api/documents - Update user documents (Protected)
router.put(
  "/",
  authenticateToken,
  asyncHandler(async (req, res) => {
    const userId = req.user._id;
    const links = documentLinks(req.body, userId);
    if (!links) return res.status(400).json(BAD_LINK);

    const updated = await collections.documents.findOneAndUpdate(
      { userId },
      { $set: { ...links, updatedAt: new Date() } },
      { returnDocument: "after", upsert: true },
    );

    res.status(200).json({
      success: true,
      message: "Documents updated successfully",
      data: updated,
    });
  }),
);

// DELETE /api/documents - Delete user documents (Protected)
router.delete(
  "/",
  authenticateToken,
  asyncHandler(async (req, res) => {
    const deleted = await collections.documents.findOneAndDelete({
      userId: req.user._id,
    });
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "No documents found to delete" });
    }
    res
      .status(200)
      .json({ success: true, message: "Documents deleted successfully" });
  }),
);

module.exports = router;
