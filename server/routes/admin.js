// Admin-only routes mounted at /api/admin
const express = require("express");
const { ObjectId } = require("mongodb");
const { collections } = require("../config/db");
const {
  asyncHandler,
  authenticateToken,
  requireAdmin,
} = require("../middleware/auth");
const { signUpload } = require("../services/cloudinary");

const router = express.Router();

// GET /api/admin/documents - Get all user documents with user info
router.get(
  "/documents",
  authenticateToken,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const allDocs = await collections.documents
      .aggregate([
        {
          $lookup: {
            from: "usersCollection",
            localField: "userId",
            foreignField: "_id",
            as: "user",
          },
        },
        { $unwind: { path: "$user", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 1,
            userId: 1,
            passportCopy: 1,
            cv: 1,
            sop: 1,
            englishProficiency: 1,
            sscCertificate: 1,
            hscCertificate: 1,
            bachelorsCertificate: 1,
            mastersCertificate: 1,
            sscTranscript: 1,
            hscTranscript: 1,
            bachelorsTranscript: 1,
            mastersTranscript: 1,
            workExperience: 1,
            lors: 1,
            validationStatus: 1,
            feedback: 1,
            createdAt: 1,
            updatedAt: 1,
            "user._id": 1,
            "user.name": 1,
            "user.email": 1,
          },
        },
      ])
      .toArray();

    res.status(200).json({ success: true, data: allDocs });
  }),
);

// PUT /api/admin/documents/feedback - Set validation status and feedback for a user
router.put(
  "/documents/feedback",
  authenticateToken,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { userId, status, feedback } = req.body;

    if (!userId) {
      return res
        .status(400)
        .json({ success: false, message: "User ID is required" });
    }
    if (!ObjectId.isValid(userId)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid user ID" });
    }

    if (feedback != null && typeof feedback !== "string") {
      return res.status(400).json({ success: false, message: "Feedback must be text" });
    }

    const validStatuses = ["pending", "approved", "rejected"];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Status must be pending, approved, or rejected",
      });
    }

    const updated = await collections.documents.findOneAndUpdate(
      { userId: new ObjectId(userId) },
      {
        $set: {
          validationStatus: status,
          feedback: feedback?.trim() || "",
          feedbackUpdatedAt: new Date(),
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" },
    );

    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "No documents found for this user" });
    }

    res.status(200).json({
      success: true,
      message: "Feedback submitted successfully",
      data: updated,
    });
  }),
);

// DELETE /api/admin/documents/:userId - Delete a user's documents
router.delete(
  "/documents/:userId",
  authenticateToken,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { userId } = req.params;
    if (!userId || !ObjectId.isValid(userId)) {
      return res.status(400).json({ success: false, message: "Invalid user ID" });
    }
    const deleted = await collections.documents.findOneAndDelete({
      userId: new ObjectId(userId),
    });
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "No documents found for this user" });
    }
    res
      .status(200)
      .json({ success: true, message: "User documents deleted successfully" });
  }),
);

// POST /api/admin/upload-signature - Signs one public upload (blog images and
// PDFs, success stories), so the open upload preset can be switched off. 503
// until the Cloudinary key is set; the page then uses the preset as before.
router.post("/upload-signature", authenticateToken, requireAdmin, (req, res) => {
  const signed = signUpload();
  if (!signed) {
    return res.status(503).json({ success: false, message: "Signed uploads are not set up yet." });
  }
  res.status(200).json({ success: true, ...signed });
});

// GET /api/admin/activity - The 100 most recent admin changes, newest first
router.get(
  "/activity",
  authenticateToken,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const entries = await collections.adminLog.find({}).sort({ _id: -1 }).limit(100).toArray();
    res.status(200).json({ success: true, data: entries });
  }),
);

module.exports = router;
