# 🎧 Music Streaming Platform - Frontend Client

> Modern, responsive web application for music streaming, built with **React 19**, **TypeScript 5.9**, **Vite 7**, and **Redux Toolkit**.

---

## 🏗️ Architecture & Directory Structure

```
frontend/
├── public/                    # Static public assets (Vite SVG, favicon)
├── src/
│   ├── api/                   # Typed API service clients
│   │   ├── http.ts            # Axios instance with auth interceptor & camelizeKeys
│   │   ├── admin.api.ts       # Admin dashboard & stats API
│   │   ├── artist.api.ts      # Artist directory and follow APIs
│   │   ├── auth.api.ts        # Authentication & profile APIs
│   │   ├── message.api.ts     # Messaging & conversations API
│   │   ├── playlist.api.ts    # Playlist retrieval & mapping
│   │   ├── track.api.ts       # Track catalog APIs
│   │   └── user.api.ts        # User profile APIs
│   │
│   ├── components/            # Reusable UI component library
│   │   ├── Common/            # Buttons, Modals, CachedImages, ContextMenus
│   │   ├── Icons/             # Lucide & custom SVG icon components
│   │   ├── Layout/            # Application layout shell & Sidebar navigation
│   │   ├── Player/            # Audio playback controls (PlayerBar, ExpandedPlayer)
│   │   └── Shared/            # TrackRow, PlaylistCard, ArtistCard
│   │
│   ├── constants/             # Environment variables & constants
│   ├── hooks/                 # Custom React hooks (useAuth, useAudioPlayer, useChat, etc.)
│   ├── i18n/                  # Internationalization resources (English, Vietnamese)
│   ├── pages/                 # Top-level view routes
│   │   ├── Admin/             # Admin analytics, user moderation, content governance
│   │   ├── Auth/              # Signin and Signup pages
│   │   ├── Home/              # Feeds, featured tracks & playlist carousels
│   │   ├── Library/           # User playlists and liked tracks
│   │   ├── Messages/          # Real-time chat & message threads
│   │   ├── Playlist/          # Playlist details and track listings
│   │   ├── Profile/           # User & artist public/private profiles
│   │   ├── Search/            # Search with filters (songs, artists, playlists)
│   │   └── Settings/          # User preferences
│   │
│   ├── store/                 # Redux Toolkit state slices
│   │   ├── playerSlice.ts     # Playback state, queue, shuffle, volume
│   │   ├── uiSlice.ts         # Modals, sidebars, active search filters
│   │   ├── homeDataSlice.ts   # Cached home page feed items
│   │   └── store.ts           # Root store setup & typed hooks
│   │
│   ├── types/                 # TypeScript interfaces, DTOs & data contracts
│   ├── utils/                 # Token helpers, image URL resolvers, formatters
│   ├── App.tsx                # App root provider & router setup
│   └── main.tsx               # Application entry point
│
├── .env                       # Environment variables (Backend Port 3000)
├── package.json               # Dependencies and build scripts
├── tsconfig.json              # TypeScript compilation settings
├── vite.config.ts             # Vite bundler configuration
└── README.md                  # Frontend documentation
```

---

## ⚙️ Environment Configuration

Configuration is managed via `.env` in the `frontend` root:

```env
VITE_IP_ADDRESS=localhost
VITE_BACKEND_PORT=3000
VITE_MINIO_PORT=9000
```

The application automatically resolves `API_BASE_URL` to `http://localhost:3000` with safe fallbacks in `src/constants/env.ts`.

---

## 🔑 Authentication & Role Routing

When logging in through `/signin` ([SigninPage.tsx](file:///d:/Projects/javascript/scripting-language/final_project/frontend/src/pages/Auth/SigninPage.tsx)):
- **Admin**: Users with `role: 'admin'` are automatically routed to the **`/admin`** dashboard.
- **Listeners & Artists**: Routed to the main home feed **`/`**.

### Pre-configured Login Accounts
| Account Type | Username | Password | Notes |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin` | `adminpassword` | Redirects to `/admin` |
| **Artist** | `artist_jane` | `password123` | Artist creator view |
| **Listener** | `aretha` | `NF` | Premium listener |
| **Listener** | `fenton` | `joh316` | Standard listener |

---

## 🚀 Getting Started

### 1. Installation
```bash
cd frontend
npm install
```

### 2. Run Development Server
```bash
npm run dev
```
Open `http://localhost:5173` in your browser.

### 3. Type Checking & Production Build
```bash
# Verify TypeScript without emitting files
npm run type-check

# Build optimized production bundle to dist/
npm run build

# Preview production build locally
npm run preview
```

### 4. Running Tests
The frontend test suite includes unit tests and full integration tests against the backend API:
```bash
# Run all tests once
npm run test:run

# Run tests in watch mode
npm run test
```

---

## 🔄 API Communication & Data Normalization

All HTTP communication is routed through `src/api/http.ts`:
1. **Bearer Authentication**: Automatically extracts `access_token` from `localStorage` and attaches the `Authorization: Bearer <token>` header to requests.
2. **Case Conversion (`camilizeKeys`)**: Intercepts backend responses (in `snake_case`) and recursively maps them to `camelCase` objects, ensuring strict TypeScript compliance with frontend interfaces.
