# Otloha

Otloha is a React + Express web application for Quran recitation evaluation, supporting Admins, Teachers, and Students, along with email verification and social OAuth sign-in (Google, Facebook, and Twitter/X).

## Prerequisites

- Node.js (v18+ recommended)
- npm

## Installation

Install the project dependencies:

```bash
npm ci --legacy-peer-deps
```

## Environment Configuration

Copy `.env.example` to `.env` and fill in your credentials:

```bash
cp .env.example .env
```

### Environment Variables

| Variable | Description |
| --- | --- |
| `SERVER_PORT` | Port for the Express backend server (default: `5000`) |
| `DB_USER`, `DB_PASSWORD`, `DB_HOST`, `DB_PORT`, `DB_NAME` | PostgreSQL database configuration |
| `GOOGLE_CLIENT_ID`, `GOOGLE_TOKEN_URI`, `GOOGLE_CLIENT_SECRET` | Google OAuth 2.0 credentials |
| `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`, `FACEBOOK_CLIENT_TOKEN` | Facebook OAuth credentials |
| `TWITTER_CLIENT_ID`, `TWITTER_CLIENT_SECRET` | Twitter/X OAuth 2.0 Client ID and Client Secret |
| `TWITTER_ACCESS_TOKEN` | Twitter/X OAuth 2.0 Access Token (used as fallback when code exchange is unavailable) |
| `TWITTER_REFRESH_TOKEN` | Twitter/X OAuth 2.0 Refresh Token (used to automatically refresh expired access tokens) |
| `EMAIL_USER`, `EMAIL_PASS` | Gmail/Nodemailer credentials for OTP and password reset emails |

### Twitter/X OAuth Flow

The `/api/auth/twitter-login` endpoint supports:
1. Standard OAuth 2.0 PKCE authorization code exchange (`code` + `codeVerifier`) via `https://api.twitter.com/2/oauth2/token`.
2. Fallback to `TWITTER_ACCESS_TOKEN` from `.env` if the code exchange does not return a token.
3. Automatic token refresh using `TWITTER_REFRESH_TOKEN` when no access token is available or when Twitter returns `401 Unauthorized` for an expired access token.

## Available Scripts

In the project directory, you can run:

### `npm start`

Runs both the Express backend (`npm run server`) and the React development server (`react-scripts start`) concurrently.\
Open [http://localhost:3000](http://localhost:3000) to view the app in your browser.

### `npm run server`

Starts only the Express backend server (`node server.js`).

### `npm test`

Launches the test runner in interactive watch mode.

### `npm run build`

Builds the React frontend for production to the `build` folder.

### `npm run eject`

**Note: this is a one-way operation. Once you `eject`, you can't go back!**

Ejects the Create React App configuration for full manual control over Webpack, Babel, and ESLint.
