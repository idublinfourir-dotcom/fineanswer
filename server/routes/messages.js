const express = require("express");
const nodemailer = require("nodemailer");
const { collections } = require("../config/db");
const { asyncHandler, authenticateToken } = require("../middleware/auth");

const router = express.Router();

const MESSAGE_TO_EMAIL =
  process.env.MESSAGE_TO_EMAIL || "fineanswer2025@gmail.com";

const MESSAGE_GAP_MS = 60 * 1000;

// Everything from the form is text: no markup or links reach the team's inbox.
const escapeHtml = (v) =>
  String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const isValidEmailFormat = (email) => {
  if (!email || typeof email !== "string") return false;
  const trimmed = email.trim().toLowerCase();
  return (
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) && trimmed.length <= 254
  );
};

// POST /api/send-message - Dashboard "Send a Message" form → email to FineAnswer
// Signed-in users only, one message a minute each, so it can't be used to flood the inbox.
router.post(
  "/",
  authenticateToken,
  asyncHandler(async (req, res) => {
    const {
      name,
      email,
      phone,
      lastEducation,
      preferredCountry,
      appointmentDate,
      message,
    } = req.body;

    if (!name || !(name + "").trim()) {
      return res.status(400).json({ success: false, message: "Name is required" });
    }
    if (!email || !(email + "").trim()) {
      return res
        .status(400)
        .json({ success: false, message: "Email is required" });
    }
    const emailNormalized = (email + "").trim().toLowerCase();
    if (!isValidEmailFormat(emailNormalized)) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid email address",
      });
    }
    if (!message || !(message + "").trim()) {
      return res
        .status(400)
        .json({ success: false, message: "Message is required" });
    }

    const emailUser = (process.env.SMTP_USER || "").trim();
    const emailPass = (process.env.SMTP_PASS || "").replace(/\s/g, "");
    if (!emailUser || !emailPass) {
      return res
        .status(503)
        .json({ success: false, message: "Email service not configured" });
    }

    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "smtp.gmail.com",
      port: Number(process.env.SMTP_PORT) || 587,
      secure: false,
      requireTLS: true,
      auth: { user: emailUser, pass: emailPass },
    });

    const text = [
      `Name: ${name}`,
      `Email (reply to): ${emailNormalized}`,
      phone ? `Phone: ${phone}` : null,
      lastEducation ? `Last Education: ${lastEducation}` : null,
      preferredCountry ? `Preferred Country: ${preferredCountry}` : null,
      appointmentDate ? `Appointment Date: ${appointmentDate}` : null,
      "",
      "Message:",
      message,
    ]
      .filter(Boolean)
      .join("\n");

    const e = escapeHtml;
    const html = `
      <h2>New message from FineAnswer dashboard</h2>
      <p><strong>Name:</strong> ${e(name)}</p>
      <p><strong>Email (reply to):</strong> <a href="mailto:${e(emailNormalized)}">${e(emailNormalized)}</a></p>
      ${phone ? `<p><strong>Phone:</strong> ${e(phone)}</p>` : ""}
      ${lastEducation ? `<p><strong>Last Education:</strong> ${e(lastEducation)}</p>` : ""}
      ${preferredCountry ? `<p><strong>Preferred Country:</strong> ${e(preferredCountry)}</p>` : ""}
      ${appointmentDate ? `<p><strong>Appointment Date:</strong> ${e(appointmentDate)}</p>` : ""}
      <p><strong>Message:</strong></p>
      <p>${e(message).replace(/\n/g, "<br>")}</p>
    `;

    const now = Date.now();
    const claimed = await collections.users.updateOne(
      {
        _id: req.user._id,
        $or: [
          { lastMessageAt: { $exists: false } },
          { lastMessageAt: { $lte: new Date(now - MESSAGE_GAP_MS) } },
        ],
      },
      { $set: { lastMessageAt: new Date(now) } },
    );
    if (!claimed.modifiedCount) {
      return res.status(429).json({
        success: false,
        message: "Please wait a minute before sending another message.",
      });
    }

    try {
      await transporter.sendMail({
        from: process.env.SMTP_FROM || `FineAnswer <${emailUser}>`,
        to: MESSAGE_TO_EMAIL,
        replyTo: emailNormalized,
        subject: `FineAnswer: Message from ${name} (${emailNormalized})`,
        text,
        html,
      });
    } catch (err) {
      // Not sent, so it doesn't count: the user can try again straight away.
      await collections.users.updateOne({ _id: req.user._id }, { $unset: { lastMessageAt: "" } });
      throw err;
    }

    res
      .status(200)
      .json({ success: true, message: "Your message has been sent successfully." });
  }),
);

module.exports = router;
