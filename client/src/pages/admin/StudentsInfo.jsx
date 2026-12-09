import React, { useEffect, useState } from "react";
import { FaCalendar, FaEnvelope, FaEye, FaGraduationCap, FaPhone, FaTimes, FaUser } from "react-icons/fa";
import { API_BASE_URL } from "../../config/api";
import "./StudentsInfo.css";

// Two-step button: first click asks, second click acts.
function ConfirmButton({ label, onConfirm }) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <button type="button" className="role-btn" onClick={() => setArmed(true)}>
        {label}
      </button>
    );
  }
  return (
    <span className="role-confirm">
      <button
        type="button"
        className="role-btn role-btn--confirm"
        onClick={() => {
          setArmed(false);
          onConfirm();
        }}
      >
        Yes, {label.toLowerCase()}
      </button>
      <button type="button" className="role-btn role-btn--cancel" onClick={() => setArmed(false)}>
        Cancel
      </button>
    </span>
  );
}

function StudentCard({ student, onViewDetails }) {
  const [imgError, setImgError] = useState(false);
  const profileImageUrl = student?.picture || student?.photoURL;
  const showImage = profileImageUrl && !imgError;

  const getInitials = () => {
    if (student?.name) {
      return student.name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2);
    }
    if (student?.email) {
      return student.email[0].toUpperCase();
    }
    return "?";
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return "—";
    const d = new Date(dateStr);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  };

  return (
    <div className="student-info-card">
      <div className="student-card-header">
        <div className="student-card-avatar">
          {showImage ? (
            <img
              src={profileImageUrl}
              alt=""
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
            />
          ) : (
            <span>{getInitials()}</span>
          )}
        </div>
        <div className="student-card-info">
          <h4>{student.name || "No name"}</h4>
          <p className="student-email">{student.email}</p>
          <span className="student-joined">Joined {formatDate(student.createdAt)}</span>
          {student.disabled && <span className="account-disabled">Disabled</span>}
        </div>
      </div>
      <div className="student-card-body">
        {student.phone && (
          <p>
            <FaPhone size={12} /> {student.phone}
          </p>
        )}
        {student.country && (
          <p>{student.city ? `${student.city}, ${student.country}` : student.country}</p>
        )}
      </div>
      <button className="view-details-btn" onClick={() => onViewDetails(student)}>
        <FaEye /> View Details
      </button>
    </div>
  );
}

function StudentDetailModal({ student, onClose, onMakeAdmin, onSetDisabled }) {
  const [imgError, setImgError] = useState(false);
  const profileImageUrl = student?.picture || student?.photoURL;
  const showImage = profileImageUrl && !imgError;

  if (!student) return null;

  const getInitials = () => {
    if (student?.name) {
      return student.name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2);
    }
    return student?.email?.[0]?.toUpperCase() || "?";
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return "—";
    const d = new Date(dateStr);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  };

  const lt = student.languageTest || {};

  return (
    <div className="student-detail-overlay" onClick={onClose}>
      <div className="student-detail-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Student Details</h3>
          <button className="modal-close" onClick={onClose} aria-label="Close">
            <FaTimes />
          </button>
        </div>
        <div className="modal-body">
          {/* Profile summary */}
          <div className="detail-section detail-profile-summary">
            <div className="detail-avatar">
              {showImage ? (
                <img
                  src={profileImageUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                />
              ) : (
                <span>{getInitials()}</span>
              )}
            </div>
            <div>
              <h4>{student.name || "No name"}</h4>
              <p>{student.email}</p>
              <p className="text-muted">Joined {formatDate(student.createdAt)}</p>
            </div>
          </div>

          <div className="detail-section role-actions">
            {/* Password sign-ups never prove they own the email, so say which kind this is before promoting. */}
            <span>
              Role: Student
              <span className="text-muted role-signin">
                {student.authProvider === "google"
                  ? "Signs in with Google (email verified)"
                  : "Password account (email not verified)"}
              </span>
            </span>
            {student.authProvider === "google" ? (
              <ConfirmButton label="Make admin" onConfirm={() => onMakeAdmin(student)} />
            ) : (
              <span className="text-muted role-signin">Only Google sign-in accounts can be made admin</span>
            )}
          </div>

          <div className="detail-section role-actions">
            <span>
              Account: {student.disabled ? "Disabled" : "Active"}
              <span className="text-muted role-signin">
                {student.disabled ? "Cannot sign in" : "Disabling signs them out everywhere"}
              </span>
            </span>
            <ConfirmButton
              label={student.disabled ? "Enable account" : "Disable account"}
              onConfirm={() => onSetDisabled(student, !student.disabled)}
            />
          </div>

          {/* Personal Information */}
          <div className="detail-section">
            <h5><FaUser /> Personal Information</h5>
            <div className="detail-grid">
              <div>
                <label>Full Name</label>
                <p>{student.name || "—"}</p>
              </div>
              <div>
                <label>Date of Birth</label>
                <p>{student.dateOfBirth || "—"}</p>
              </div>
              <div>
                <label><FaEnvelope /> Email</label>
                <p>{student.email || "—"}</p>
              </div>
              <div>
                <label><FaPhone /> Phone</label>
                <p>{student.phone || "—"}</p>
              </div>
              <div>
                <label>Country</label>
                <p>{student.country || "—"}</p>
              </div>
              <div>
                <label>City</label>
                <p>{student.city || "—"}</p>
              </div>
              <div className="full-width">
                <label>Address</label>
                <p>{student.address || "—"}</p>
              </div>
              <div>
                <label>Postal Code</label>
                <p>{student.postalCode || "—"}</p>
              </div>
            </div>
          </div>

          {/* Educational Background */}
          <div className="detail-section">
            <h5><FaGraduationCap /> Educational Background</h5>
            <div className="detail-grid">
              <div className="full-width">
                <label>Highest Education</label>
                <p>{student.highestEducation || "—"}</p>
              </div>
              <div className="full-width">
                <label>University</label>
                <p>{student.university || "—"}</p>
              </div>
              <div>
                <label>Graduation Year</label>
                <p>{student.graduationYear || "—"}</p>
              </div>
              <div>
                <label>GPA / CGPA</label>
                <p>{student.gpa || "—"}</p>
              </div>
              <div className="full-width">
                <label>Work Experience</label>
                <p>{student.workExperience || "—"}</p>
              </div>
              <div>
                <label>Years of Experience</label>
                <p>{student.yearsOfExperience || "—"}</p>
              </div>
            </div>
          </div>

          {/* Language Proficiency */}
          {(lt.testType || lt.overallScore) && (
            <div className="detail-section">
              <h5>Language Proficiency Test</h5>
              <div className="detail-grid">
                <div>
                  <label>Test Type</label>
                  <p>{lt.testType || "—"}</p>
                </div>
                <div>
                  <label>Overall Score</label>
                  <p>{lt.overallScore || "—"}</p>
                </div>
                <div><label>Reading</label><p>{lt.reading || "—"}</p></div>
                <div><label>Writing</label><p>{lt.writing || "—"}</p></div>
                <div><label>Listening</label><p>{lt.listening || "—"}</p></div>
                <div><label>Speaking</label><p>{lt.speaking || "—"}</p></div>
              </div>
            </div>
          )}

          {/* Progress Tracker */}
          {student.progressTracker?.length > 0 && (
            <div className="detail-section">
              <h5><FaCalendar /> Progress Tracker</h5>
              <ul className="progress-list">
                {student.progressTracker.map((item, i) => (
                  <li key={i}>
                    <strong>{item.title || `Step ${i + 1}`}</strong>
                    {item.description && <span> — {item.description}</span>}
                    {item.status && (
                      <span className={`status-badge ${item.status}`}>{item.status}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function StudentsInfo() {
  const [students, setStudents] = useState([]);
  const [admins, setAdmins] = useState([]);
  const [roleError, setRoleError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [search, setSearch] = useState("");
  const [activity, setActivity] = useState([]);

  // The log of admin changes; reloaded after each change made on this page.
  const loadActivity = async () => {
    const response = await fetch(`${API_BASE_URL}/admin/activity`, {
      headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
    }).catch(() => null);
    const data = response?.ok ? await response.json().catch(() => null) : null;
    if (data?.data) setActivity(data.data);
  };

  useEffect(() => {
    loadActivity();
  }, []);

  useEffect(() => {
    const fetchStudents = async () => {
      try {
        setLoading(true);
        setError(null);
        const token = localStorage.getItem("token");
        if (!token) {
          setError("Please log in to view students.");
          setLoading(false);
          return;
        }

        const response = await fetch(`${API_BASE_URL}/users`, {
          headers: { Authorization: `Bearer ${token}` },
        });

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.message || "Failed to fetch students");
        }

        const allUsers = data.users || [];
        setStudents(allUsers.filter((u) => !u.isAdmin));
        setAdmins(allUsers.filter((u) => u.isAdmin));
      } catch (err) {
        setError(err.message || "Failed to load students");
        setStudents([]);
      } finally {
        setLoading(false);
      }
    };

    fetchStudents();
  }, []);

  const setDisabled = async (user, disabled) => {
    setRoleError(null);
    try {
      const response = await fetch(`${API_BASE_URL}/users/${user._id}/status`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({ disabled }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Could not change the account");
      setStudents((list) => list.map((u) => (u._id === user._id ? { ...u, ...data.data } : u)));
    } catch (err) {
      setRoleError(err.message);
    } finally {
      setSelectedStudent(null);
      loadActivity();
    }
  };

  const changeRole = async (user, isAdmin) => {
    setRoleError(null);
    try {
      const response = await fetch(`${API_BASE_URL}/users/${user._id}/role`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
        body: JSON.stringify({ isAdmin }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Could not change role");
      const updated = { ...user, ...data.data };
      if (isAdmin) {
        setStudents((list) => list.filter((u) => u._id !== user._id));
        setAdmins((list) => [...list, updated]);
      } else {
        setAdmins((list) => list.filter((u) => u._id !== user._id));
        setStudents((list) => [...list, updated]);
      }
    } catch (err) {
      setRoleError(err.message);
    } finally {
      setSelectedStudent(null); // close the modal so the result or error is visible
      loadActivity();
    }
  };

  const filteredStudents = students.filter((s) => {
    const q = search.toLowerCase();
    return (
      (s.name || "").toLowerCase().includes(q) ||
      (s.email || "").toLowerCase().includes(q) ||
      (s.phone || "").includes(q)
    );
  });

  return (
    <div className="students-info-page">
      <div className="students-info-header">
        <h2>Students Info</h2>
        <p>View all students who have registered on the platform</p>
        <div className="students-search">
          <input
            type="text"
            placeholder="Search by name, email, or phone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {roleError && <div className="students-error">{roleError}</div>}

      {!loading && !error && admins.length > 0 && (
        <div className="admins-section">
          <h3>Admins</h3>
          <ul>
            {admins.map((a) => (
              <li key={a._id}>
                <span>
                  {a.name || "No name"} <span className="text-muted">{a.email}</span>
                </span>
                {a.isOwner ? (
                  <span className="text-muted">Owner</span>
                ) : (
                  <ConfirmButton label="Remove admin" onConfirm={() => changeRole(a, false)} />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {activity.length > 0 && (
        <details className="activity-section">
          <summary>Recent admin activity ({activity.length})</summary>
          <ul>
            {activity.map((e) => (
              <li key={e._id}>
                <span>
                  {new Date(e.at).toLocaleString()} <span className="text-muted">{e.adminEmail}</span>
                </span>
                <span className="text-muted">
                  {e.method} {e.path} ({e.status})
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {loading && (
        <div className="students-loading">Loading students...</div>
      )}

      {error && (
        <div className="students-error">{error}</div>
      )}

      {!loading && !error && filteredStudents.length === 0 && (
        <div className="students-empty">
          {search ? "No students match your search." : "No students have registered yet."}
        </div>
      )}

      {!loading && !error && filteredStudents.length > 0 && (
        <div className="students-grid">
          {filteredStudents.map((student) => (
            <StudentCard
              key={student._id}
              student={student}
              onViewDetails={setSelectedStudent}
            />
          ))}
        </div>
      )}

      {selectedStudent && (
        <StudentDetailModal
          student={selectedStudent}
          onClose={() => setSelectedStudent(null)}
          onMakeAdmin={(student) => changeRole(student, true)}
          onSetDisabled={setDisabled}
        />
      )}
    </div>
  );
}
