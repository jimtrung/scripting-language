# 🎵 Music Streaming Platform - Monorepo

> A modern, full-stack music streaming ecosystem featuring a **NestJS (JavaScript)** RESTful backend, a **React 19 + TypeScript** web application, and a **Go (Bubble Tea TUI)** mock data generator.

---

## 🏛️ System Architecture

```mermaid
flowchart TD
    subgraph Client["🖥️ Frontend (React 19 + Vite)"]
        UI["Web Player & Admin Dashboard<br/>Port :5173"]
        Redux["Redux Toolkit (State Management)"]
        Axios["Axios Client (camilizeKeys Interceptor)"]
        UI --> Redux
        UI --> Axios
    end

    subgraph Service["⚙️ Backend (NestJS / Node.js)"]
        API["REST API Server<br/>Port :3000"]
        Auth["Auth & JWT Module"]
        Catalog["Tracks, Albums & Artists"]
        Playlist["Playlists & Favorites"]
        Admin["Admin & Moderation"]
        Msg["Messages & Chat"]
        Upload["Multer Multipart Middleware"]
        API --> Auth
        API --> Catalog
        API --> Playlist
        API --> Admin
        API --> Msg
        API --> Upload
    end

    subgraph Tooling["🛠️ Mock Data Generator (Go)"]
        TUI["Bubble Tea Terminal UI (new-mock)"]
        MockGen["Dataset Compiler & Exporter"]
        TUI --> MockGen
    end

    Axios -->|HTTP REST / JWT| API
    MockGen -->|API-based Seeding| API
```

---

## 📁 Repository Structure

```
final_project/
├── backend/                  # NestJS JavaScript RESTful API service
│   ├── src/                  # Modular architecture (auth, track, playlist, artist, admin, messages, search)
│   ├── package.json          # Node dependencies & scripts
│   └── README.md             # Backend in-depth documentation
│
├── frontend/                 # React 19 + TypeScript + Vite web client
│   ├── src/                  # Components, pages, hooks, store, and API clients
│   ├── public/               # Public static assets
│   ├── .env                  # Frontend environment configuration (Port 3000)
│   ├── package.json          # Frontend dependencies & scripts
│   └── README.md             # Frontend in-depth documentation
│
├── mock/                     # Go-based API mock data generator
│   ├── assets/               # Seed media (avatars, covers, songs, name lists)
│   ├── internal/             # API client, generator context, store, and TUI
│   ├── output/               # Exported datasets (JSON)
│   ├── main.go               # Go CLI entry point
│   └── README.md             # Mock generator in-depth documentation
│
└── README.md                 # Project root documentation (this file)
```

---

## 🚀 Quick Start Guide

### 1. Prerequisites
- **Node.js**: v18.0.0 or higher
- **npm** or **pnpm**
- **Go**: v1.23 or higher (optional, only needed for running the mock generator)

---

### 2. Run the Backend API
The backend runs on **port 3000** by default (standard NestJS default).

```bash
cd backend
npm install
npm run start:dev
```

* Backend healthcheck: `http://localhost:3000/`
* API base URL: `http://localhost:3000`

---

### 3. Run the Frontend Web Client
The frontend connects to `http://localhost:3000` by default.

```bash
cd frontend
npm install
npm run dev
```

* Open your browser at: `http://localhost:5173`

---

### 4. Seed Data Using Mock Generator (Optional)
The mock tool interacts directly with the running backend via HTTP:

```bash
cd mock
go run .
```

* Or run the pre-built binary:
```powershell
.\new-mock.exe
```

---

## 🔐 Pre-seeded Test Accounts

The backend includes pre-configured credentials for testing and development:

| Role | Username | Password | Notes |
| :--- | :--- | :--- | :--- |
| **Administrator** | `admin` | `adminpassword` | Redirects automatically to `/admin` dashboard |
| **Artist** | `artist_jane` | `password123` | Creator account with publishing capabilities |
| **Listener (Premium)** | `aretha` | `NF` | Test user from `dataset_q.json` |
| **Listener** | `fenton` | `joh316` | Standard user account |
| **Listener** | `afif` | `jboss4` | Standard user account |
| **Listener (Special chars)** | `nettie` | `?award` | Password with special characters |
| **Listener (Spaces in pwd)** | `walley` | `HPOFFICE DATA` | Password with space characters |

---

## 🧪 Verification & Test Suites

Both services contain comprehensive test suites that can be executed independently:

```bash
# Backend unit tests
cd backend
npm test

# Frontend unit & integration tests (runs against backend)
cd frontend
npm run test:run

# Frontend TypeScript check & production build
npm run type-check
npm run build
```

**Results:**
- **Frontend Vitest**: `46 passed (46)` across all 3 suites (`auth.api.test.ts`, `playerSlice.test.ts`, `PlayerBar.test.tsx`).
- **Backend Jest**: `1 passed (1)` unit test suite.
- **Frontend Build**: TypeScript type-check and Vite build produce clean production bundles with 0 errors.

---

## 📖 Component Documentation

For granular details on each project module, please refer to their respective guides:
* [Backend Documentation](file:///d:/Projects/javascript/scripting-language/final_project/backend/README.md)
* [Frontend Documentation](file:///d:/Projects/javascript/scripting-language/final_project/frontend/README.md)
* [Mock Generator Documentation](file:///d:/Projects/javascript/scripting-language/final_project/mock/README.md)
