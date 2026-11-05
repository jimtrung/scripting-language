# 🎵 Music Streaming Platform - Backend API

> Robust and scalable NestJS RESTful API powering the music streaming platform, implemented in JavaScript with Babel decorators and Express HTTP adapter.

---

## 📌 Architecture & Features

The backend is built with **NestJS in JavaScript (ES Modules)**, utilizing `@babel/register` with legacy decorators and the NestJS `@Bind(...)` parameter decorator pattern. It supports both JSON REST API calls from the React frontend and multipart/form-data uploads from the Go mock data generator.

### 🏗️ Source Directory Layout

```
backend/
├── src/
│   ├── admin/                # Administrator endpoints (stats, user/artist/track management)
│   │   ├── admin.controller.js
│   │   ├── admin.service.js
│   │   └── admin.module.js
│   │
│   ├── artist/               # Artist discovery, follow/unfollow, creator operations
│   │   ├── artist.controller.js
│   │   ├── artist.service.js
│   │   └── artist.module.js
│   │
│   ├── auth/                 # Authentication, JWT tokens, profile management
│   │   ├── auth.controller.js
│   │   ├── auth.service.js
│   │   ├── jwt-auth.guard.js
│   │   └── auth.module.js
│   │
│   ├── messages/             # Direct messaging between listeners and artists
│   │   ├── messages.controller.js
│   │   ├── messages.service.js
│   │   └── messages.module.js
│   │
│   ├── playlist/             # Playlist CRUD, track sequencing (/playlist & /playlists)
│   │   ├── playlist.controller.js
│   │   ├── playlists.controller.js
│   │   ├── playlist.service.js
│   │   └── playlist.module.js
│   │
│   ├── search/               # Global search across tracks, artists, and albums
│   │   ├── search.controller.js
│   │   ├── search.service.js
│   │   └── search.module.js
│   │
│   ├── track/                # Track catalog, audio streaming & user favorites
│   │   ├── track.controller.js
│   │   ├── tracks.controller.js
│   │   ├── favorites.controller.js
│   │   ├── stream.controller.js
│   │   ├── track.service.js
│   │   └── track.module.js
│   │
│   ├── users/                # User profile endpoints (/users/profile)
│   │   ├── users.controller.js
│   │   └── users.module.js
│   │
│   ├── app.controller.js     # Health check endpoint (GET /)
│   ├── app.module.js         # Root application module
│   └── main.js               # Application bootstrap, CORS & Multer setup
│
├── test/                     # E2E test configuration
├── index.js                  # Babel register hook entry point
├── babel.config.json         # Babel preset & decorator configuration
├── package.json              # Project scripts & dependencies
└── README.md                 # Backend documentation
```

---

## 📡 API Endpoint Reference

### 🔐 1. Authentication & Profile (`/auth`, `/users`)
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :---: |
| `POST` | `/auth/signup` | Register new user account | No |
| `POST` | `/auth/register` | Alias for signup | No |
| `POST` | `/auth/signin` | Authenticate user & return JWT `access_token` | No |
| `POST` | `/auth/login` | Alias for signin | No |
| `POST` | `/auth/logout` | Terminate active session | No |
| `GET` | `/auth/refresh` | Issue new access token | Bearer Token |
| `POST` | `/auth/resend-verification-email` | Resend verification email | No |
| `GET` | `/auth/me` | Fetch authenticated user entity | Bearer Token |
| `GET` | `/auth/profile` | Retrieve profile of authenticated user | Bearer Token |
| `GET` | `/auth/profile/:username` | Public profile lookup by username | No |
| `PUT` | `/auth/profile` | Update profile (JSON or multipart with `avatar`) | Bearer Token |
| `GET` | `/users/profile` | Alias for authenticated user profile | Bearer Token |
| `PUT` | `/users/profile` | Alias for updating profile | Bearer Token |

### 🎵 2. Tracks & Streaming (`/track`, `/tracks`, `/stream`, `/favorites`)
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :---: |
| `GET` | `/track` | List all tracks as `TrackDTO[]` | No |
| `GET` | `/track/:id` | Get single track details | No |
| `POST` | `/track` | Create/upload track (JSON or multipart audio + cover) | Bearer Token |
| `PUT` | `/track/:id` | Update track metadata | Bearer Token |
| `DELETE` | `/track/:id` | Remove/delete track | Bearer Token |
| `GET` | `/tracks` | Plural endpoint alias | No |
| `GET` | `/tracks/:id` | Plural endpoint alias | No |
| `GET` | `/stream/:trackId` | Stream audio chunk or redirect to media URL | No |
| `POST` | `/favorites/:trackId` | Add track to user favorites | Optional |
| `DELETE` | `/favorites/:trackId` | Remove track from user favorites | Optional |

### 📚 3. Playlists (`/playlist`, `/playlists`)
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :---: |
| `GET` | `/playlist/all` | Get all playlists with track previews | No |
| `GET` | `/playlist/:id` | Get detailed playlist with full track list | No |
| `POST` | `/playlist` | Create custom playlist | Bearer Token |
| `POST` | `/playlist/add` | Add track to playlist (mock generator format) | Bearer Token |
| `PATCH` | `/playlist/:id` | Update playlist metadata | Bearer Token |
| `DELETE` | `/playlist/:id` | Delete custom playlist | Bearer Token |
| `POST` | `/playlist/:id/tracks` | Add track to playlist (frontend format) | Bearer Token |
| `DELETE` | `/playlist/:id/tracks/:trackId` | Remove track from playlist | Bearer Token |
| `*` | `/playlists/*` | Identical routes mirrored under `/playlists` | - |

### 🎨 4. Artists (`/artist`)
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :---: |
| `GET` | `/artist` | Get paginated artist directory | No |
| `GET` | `/artist/:id` | Get artist details by ID | No |
| `POST` | `/artist` | Create artist profile (JSON `{ "name": "..." }`) | Bearer Token |
| `POST` | `/artist/:id/follow` | Follow artist | Bearer Token |
| `DELETE` | `/artist/:id/follow` | Unfollow artist | Bearer Token |
| `GET` | `/artist/:id/follow/status` | Check if user follows artist | Bearer Token |
| `POST` | `/artist/auth/login` | Dedicated artist login | No |
| `POST` | `/artist/auth/logout` | Dedicated artist logout | No |
| `GET` | `/artist/profile` | Artist profile and bio | Bearer Token |
| `PUT` | `/artist/profile` | Update artist profile and bio | Bearer Token |
| `POST` | `/artist/tracks/upload` | Multipart track upload for creators | Bearer Token |
| `GET` | `/artist/tracks` | List artist's uploaded tracks | Bearer Token |
| `PATCH` | `/artist/tracks/:id` | Update track metadata | Bearer Token |
| `DELETE` | `/artist/tracks/:id` | Unpublish/delete track | Bearer Token |
| `POST` | `/artist/albums` | Create album container | Bearer Token |
| `PATCH` | `/artist/albums/:id` | Update album details | Bearer Token |
| `DELETE` | `/artist/albums/:id` | Delete album | Bearer Token |
| `POST` | `/artist/albums/:id/tracks` | Assign track to album | Bearer Token |
| `DELETE` | `/artist/albums/:id/tracks/:trackId`| Remove track from album | Bearer Token |

### 🛡️ 5. Administration (`/admin`)
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :---: |
| `POST` | `/admin/auth/login` | Administrator authentication | No |
| `POST` | `/admin/auth/logout` | Administrator session termination | No |
| `GET` | `/admin/stats` | Dashboard analytical metrics and growth stats | No |
| `GET` | `/admin/analytics/overview` | Alias for dashboard metrics | No |
| `GET` | `/admin/users` | List registered user directory | No |
| `GET` | `/admin/artists` | List registered artist directory | No |
| `PUT` | `/admin/users/:id` | Update user roles & verification status | No |
| `PATCH` | `/admin/users/:id/role` | Update user role | No |
| `PATCH` | `/admin/users/:id/status` | Update account status | No |
| `DELETE` | `/admin/users/:id` | Delete user account | No |
| `DELETE` | `/admin/artists/:id` | Remove artist profile | No |
| `DELETE` | `/admin/tracks/:id` | Remove track from catalog | No |
| `GET` | `/admin/moderation/queue` | Review flagged media entities | No |
| `POST` | `/admin/moderation/action` | Approve or reject moderation items | No |
| `GET` | `/admin/catalog` | Global catalog inspection | No |

### 💬 6. Messages (`/messages`)
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :---: |
| `GET` | `/messages/conversations` | Get user's conversation threads | Bearer Token |
| `GET` | `/messages/:otherUserId` | Get chat history with another user | Bearer Token |
| `POST` | `/messages/:otherUserId` | Send message to user | Bearer Token |

### 🔍 7. Global Search (`/search`)
| Method | Endpoint | Description | Auth Required |
| :--- | :--- | :--- | :---: |
| `GET` | `/search?q=query` | Full-text search across songs, artists & albums | No |

---

## 🛠️ Tech Stack & Key Libraries

- **Runtime & Framework**: [Node.js](https://nodejs.org/), [NestJS v12](https://nestjs.com/) (Express HTTP adapter)
- **Language**: JavaScript with ES Modules (`type: "module"` emulation via `@babel/register`)
- **Decorators**: `@babel/plugin-proposal-decorators` with legacy version and `@Bind(...)`
- **Security & Tokens**: `jsonwebtoken` (JWT), `bcryptjs` (password hashing)
- **Multipart Uploads**: `multer` memory storage for avatars, covers, and audio files
- **Testing**: Jest unit testing suite

---

## 🚀 Getting Started

### Installation
```bash
cd backend
npm install
```

### Running the Server
```bash
# Development mode (starts on default NestJS port 3000)
npm run start:dev

# Standard run
npm start
```

### Running Tests
```bash
# Run unit tests
npm test

# Run tests with coverage
npm run test:cov
```
