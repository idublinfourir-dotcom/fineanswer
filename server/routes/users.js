const express = require("express");
const bcrypt = require("bcryptjs");
const { ObjectId } = require("mongodb");
const { collections } = require("../config/db");
const {
  asyncHandler,
  authenticateToken,
  publicUser,
  requireAdmin,
  signToken,
} = require("../middleware/auth");

const router = express.Router();

// POST /api/users - Register a new user
router.post(
  "/",
  asyncHandler(async (req, res) => {
    const {
      name,
      email,
      phone,
      password,
      authProvider = "email",
    } = req.body;

    if (!name || !email || typeof name !== "string" || typeof email !== "string") {
      return res.status(400).json({
        success: false,
        message: "Name and email are required fields",
      });
    }

    // Google accounts are created only by /api/auth/google, which verifies the Google token.
    if (authProvider !== "email") {
      return res.status(400).json({
        success: false,
        message: "Please use \"Sign in with Google\" on the login page.",
      });
    }

    if (!password || typeof password !== "string") {
      return res.status(400).json({
        success: false,
        message: "Password is required for email authentication",
      });
    }
    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 6 characters long",
      });
    }

    const existingUser = await collections.users.findOne({ email });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: "User with this email already exists",
      });
    }

    const newUser = {
      name,
      email,
      authProvider,
      isAdmin: false, // admin is granted per user via PUT /api/users/:id/role
      progressTracker: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    if (phone) newUser.phone = phone;
    const salt = await bcrypt.genSalt(10);
    newUser.password = await bcrypt.hash(password, salt);

    const result = await collections.users.insertOne(newUser);
    const user = await collections.users.findOne({ _id: result.insertedId });

    const token = signToken(user);

    res.status(201).json({
      success: true,
      message: "User created successfully",
      token,
      isAdmin: user.isAdmin || false,
      data: publicUser(user),
    });
  }),
);

// GET /api/users - Get all users (ADMIN ONLY)
router.get(
  "/",
  authenticateToken,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const users = await collections.users.find({}).toArray();
    res.status(200).json({
      success: true,
      users: users.map(publicUser),
    });
  }),
);

// GET /api/users/me/progress-tracker - Get own tracker (any authenticated user)
// IMPORTANT: must be defined BEFORE /api/users/:id and /api/users/:userId/progress-tracker
router.get(
  "/me/progress-tracker",
  authenticateToken,
  asyncHandler(async (req, res) => {
    const user = await collections.users.findOne({ _id: req.user._id });
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    res.status(200).json({ timeline: user.progressTracker || [] });
  }),
);

// GET /api/users/:userId/progress-tracker - Get a user's tracker (ADMIN ONLY)
router.get(
  "/:userId/progress-tracker",
  authenticateToken,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { userId } = req.params;
    if (!ObjectId.isValid(userId)) {
      return res.status(400).json({ message: "Invalid user ID format" });
    }
    const user = await collections.users.findOne({ _id: new ObjectId(userId) });
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    res.status(200).json({ timeline: user.progressTracker || [] });
  }),
);

// PUT /api/users/:userId/progress-tracker - Update a user's tracker (ADMIN ONLY)
router.put(
  "/:userId/progress-tracker",
  authenticateToken,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { userId } = req.params;
    const { timeline } = req.body;
    if (!ObjectId.isValid(userId)) {
      return res.status(400).json({ message: "Invalid user ID format" });
    }
    if (!Array.isArray(timeline)) {
      return res.status(400).json({ message: "Timeline must be an array" });
    }
    const result = await collections.users.findOneAndUpdate(
      { _id: new ObjectId(userId) },
      { $set: { progressTracker: timeline, updatedAt: new Date() } },
      { returnDocument: "after" },
    );
    if (!result) {
      return res.status(404).json({ message: "User not found" });
    }
    res.status(200).json({
      message: "Progress tracker updated successfully",
      user: { _id: result._id, progressTracker: result.progressTracker },
    });
  }),
);

// PUT /api/users/:id/role - Make a user an admin or a student (ADMIN ONLY)
// The only place isAdmin changes after an account is created.
router.put(
  "/:id/role",
  authenticateToken,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { isAdmin } = req.body ?? {};
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid user ID format" });
    }
    if (typeof isAdmin !== "boolean") {
      return res.status(400).json({ success: false, message: "isAdmin must be true or false" });
    }
    // Admins can't change their own role, and nobody can change the owner's
    // (isOwner, set only in the database), so the site always keeps an admin.
    if (req.user._id.equals(new ObjectId(id))) {
      return res.status(400).json({ success: false, message: "You can't change your own role." });
    }

    // Only accounts whose email Google has verified can become admin: a password
    // sign-up never proves it owns the address. Demoting works for any account.
    const filter = { _id: new ObjectId(id), isOwner: { $ne: true } };
    if (isAdmin) filter.authProvider = "google";
    const user = await collections.users.findOneAndUpdate(
      filter,
      // Who changed the role and when, so an unexpected admin can be traced.
      { $set: { isAdmin, roleChangedBy: req.user._id, roleChangedAt: new Date(), updatedAt: new Date() } },
      { returnDocument: "after" },
    );
    if (!user) {
      const existing = await collections.users.findOne({ _id: new ObjectId(id) });
      if (!existing) {
        return res.status(404).json({ success: false, message: "User not found" });
      }
      if (existing.isOwner) {
        return res.status(403).json({ success: false, message: "The owner's role can't be changed." });
      }
      return res.status(400).json({
        success: false,
        message: "Only accounts that sign in with Google can be made admin.",
      });
    }
    res.status(200).json({
      success: true,
      message: isAdmin ? "User is now an admin" : "User is now a student",
      data: publicUser(user),
    });
  }),
);

// PUT /api/users/:id/status - Disable or enable an account (ADMIN ONLY)
// A disabled account can't sign in in any way, and its existing logins stop
// working on their next request.
router.put(
  "/:id/status",
  authenticateToken,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { disabled } = req.body ?? {};
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid user ID format" });
    }
    if (typeof disabled !== "boolean") {
      return res.status(400).json({ success: false, message: "disabled must be true or false" });
    }
    if (req.user._id.equals(new ObjectId(id))) {
      return res.status(400).json({ success: false, message: "You can't disable your own account." });
    }

    const update = {
      $set: { disabled, statusChangedBy: req.user._id, statusChangedAt: new Date(), updatedAt: new Date() },
    };
    // Disabling also ends every login, so enabling later doesn't revive old ones.
    if (disabled) update.$inc = { tokenVersion: 1 };
    const user = await collections.users.findOneAndUpdate(
      { _id: new ObjectId(id), isOwner: { $ne: true } },
      update,
      { returnDocument: "after" },
    );
    if (!user) {
      const owner = await collections.users.findOne({ _id: new ObjectId(id), isOwner: true });
      return owner
        ? res.status(403).json({ success: false, message: "The owner's account can't be disabled." })
        : res.status(404).json({ success: false, message: "User not found" });
    }
    res.status(200).json({
      success: true,
      message: disabled ? "Account disabled" : "Account enabled",
      data: publicUser(user),
    });
  }),
);

// PUT /api/users/me/profile - Update current user's profile
router.put(
  "/me/profile",
  authenticateToken,
  asyncHandler(async (req, res) => {
    const userId = req.user._id;
    const {
      name,
      dateOfBirth,
      phone,
      country,
      city,
      address,
      postalCode,
      highestEducation,
      university,
      graduationYear,
      gpa,
      workExperience,
      yearsOfExperience,
      languageTest,
      picture,
    } = req.body;

    const updateFields = { updatedAt: new Date() };
    if (name !== undefined) updateFields.name = name;
    if (dateOfBirth !== undefined) updateFields.dateOfBirth = dateOfBirth;
    if (phone !== undefined) updateFields.phone = phone;
    if (country !== undefined) updateFields.country = country;
    if (city !== undefined) updateFields.city = city;
    if (address !== undefined) updateFields.address = address;
    if (postalCode !== undefined) updateFields.postalCode = postalCode;
    if (highestEducation !== undefined)
      updateFields.highestEducation = highestEducation;
    if (university !== undefined) updateFields.university = university;
    if (graduationYear !== undefined)
      updateFields.graduationYear = graduationYear;
    if (gpa !== undefined) updateFields.gpa = gpa;
    if (workExperience !== undefined)
      updateFields.workExperience = workExperience;
    if (yearsOfExperience !== undefined)
      updateFields.yearsOfExperience = yearsOfExperience;
    if (languageTest !== undefined && typeof languageTest === "object")
      updateFields.languageTest = languageTest;
    if (picture !== undefined) updateFields.picture = picture;

    const result = await collections.users.findOneAndUpdate(
      { _id: userId },
      { $set: updateFields },
      { returnDocument: "after" },
    );

    if (!result) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      data: publicUser(result),
    });
  }),
);

module.exports = router;
