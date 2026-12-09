# FineAnswer – Study Abroad

A full-stack web application for study abroad consultancy, helping students explore universities, manage their applications, and access expert guidance for studying overseas.

## Project Structure

```
FineAnswer/
├── client/                 # React frontend
│   ├── src/
│   │   ├── components/     # Reusable UI components
│   │   ├── pages/          # Page components & admin
│   │   ├── Firebase/       # Firebase config
│   │   ├── services/       # API clients
│   │   └── utils/          # Helpers (e.g. Cloudinary)
│   └── vite.config.js
├── server/                 # Express backend
│   └── index.js            # API routes & logic
└── README.md
```

## Features

### Public

- **Landing page** – Hero, services, countries, success stories, contact
- **Country pages** – Australia, UK, Ireland
- **Blog** – Public blog
- **Contact** – Contact form/section

### User (student)

- **Auth** – Email/password & Google Sign-In
- **Forgot password** – OTP via email
- **Dashboard** – Overview, universities, documents, sessions, messages
- **Profile** – Personal info, education, language test scores (editable)
- **Progress tracker** – Visa/application progress

### Admin

- **Dashboard** – Overview
- **Analytics** – Metrics
- **Success stories** – Add/edit stories shown on landing page
- **Blog** – Manage blog posts
- **Career** – Career-related content
- **Tracker update** – Update students’ progress
- **Sessions** – Manage sessions
- **Students Info** – View registered students (cards + details)

## Getting Started

### Prerequisites

- Node.js 18+
- MongoDB Atlas account (or local MongoDB)
- Firebase project (for Google Sign-In)

### 1. Clone & Install

```bash
git clone <repository-url>
cd FineAnswer

# Install client dependencies
cd client && npm install

# Install server dependencies
cd ../server && npm install
```

### 2. Environment Variables

**Server (`server/.env`)**

```env
DB_USER=your_mongodb_user
DB_PASSWORD=your_mongodb_password
# Long random value, e.g. from `openssl rand -hex 32`. The server refuses to start with a placeholder.
JWT_SECRET=your_jwt_secret

# For forgot-password emails
FRONTEND_URL=http://localhost:5173
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=your-email@gmail.com
SMTP_PASS=your_gmail_app_password
SMTP_FROM=FineAnswer <your-email@gmail.com>

# Course search (/api/programs/search reads the "Final Sheet" tab)
GOOGLE_SPREADSHEET_ID=sheet_id_or_full_url
# Service account key as a one-line JSON string. Share the sheet with its client_email.
GOOGLE_APPLICATION_CREDENTIALS_JSON={"type":"service_account",...}

# Signed uploads (optional). With both set, the server signs every upload:
# student documents become private (opened only through the server), blog and
# success-story files stay public. Without them, uploads use the open preset as
# before. Once a real upload of each kind works, the unsigned preset can be
# switched off in Cloudinary. Cloudinary console: Settings > API Keys.
CLOUDINARY_API_KEY=your_cloudinary_api_key
CLOUDINARY_API_SECRET=your_cloudinary_api_secret
```

**Client (`client/.env` or `client/.env.local`)**

```env
VITE_APIKEY=...
VITE_AUTHDOMAIN=...
VITE_PROJECTID=...
VITE_STORAGEBUCKET=...
VITE_MESSAGINGSENDERID=...
VITE_APPID=...
VITE_MEASUREMENTID=...
```

**Admin access**

Admin is a role stored on each user (`isAdmin`). New accounts are students, logins never change the role, and only an admin can change it, from the Students Info page (`PUT /api/users/:id/role`). Admins cannot change their own role, and only Google sign-in accounts can be made admin. One account can be the owner (`isOwner`): nobody can remove its admin role or disable it, so the site always keeps an admin. No route sets `isOwner`. On a fresh database, make the first admin the owner by hand (use the account's own email, as stored): `db.usersCollection.updateOne({ email: "you@example.com" }, { $set: { isAdmin: true, isOwner: true } })`.

### 3. Run

```bash
# Terminal 1 – backend
cd server && npm run dev

# Terminal 2 – frontend
cd client && npm run dev
```

- Frontend: http://localhost:5173
- Backend: http://localhost:5000

### 4. Build for production

```bash
cd client && npm run build
cd ../server && npm start
```

## API Overview

| Method | Endpoint                          | Description             |
| ------ | --------------------------------- | ----------------------- |
| POST   | `/api/auth/login`                 | Email/password login    |
| POST   | `/api/auth/google`                | Google OAuth login      |
| GET    | `/api/auth/me`                    | Current user (auth)     |
| POST   | `/api/auth/forgot-password`       | Request OTP             |
| POST   | `/api/auth/reset-password`        | Reset password with OTP |
| POST   | `/api/users`                      | Register                |
| PUT    | `/api/users/me/profile`           | Update profile (auth)   |
| GET    | `/api/users`                      | List users (admin)      |
| GET    | `/api/users/me/progress-tracker`  | Own progress (auth)     |
| PUT    | `/api/users/:id/progress-tracker` | Update progress (admin) |
| PUT    | `/api/users/:id/role`             | Make admin or student (admin) |
| GET    | `/api/success-stories`            | Public success stories  |
| POST   | `/api/success-stories`            | Create story (admin)    |
| DELETE | `/api/success-stories/:id`        | Delete story (admin)    |

## Scripts

| Location | Command         | Description           |
| -------- | --------------- | --------------------- |
| client   | `npm run dev`   | Start Vite dev server |
| client   | `npm run build` | Production build      |
| server   | `npm run dev`   | Start with nodemon    |
| server   | `npm start`     | Start production      |
| server   | `npm test`      | Server tests; needs `mongod` installed (each suite starts a throwaway local database, never the one in `.env`) |

## License

ISC
