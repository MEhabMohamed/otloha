require('dotenv').config();
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const nodemailer = require('nodemailer');

const app = express();
const port = process.env.PORT || process.env.SERVER_PORT || 5000;

app.use(cors());
app.use(express.json({ limit: '50mb' }));

// In-memory stores for OTP and password reset
const otps = {};

// JWT helper for reset tokens
const JWT_SECRET = process.env.JWT_SECRET || 'otloha-session-secret-jwt-key';

function signToken(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

function verifyToken(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, signature] = parts;
    const expectedSig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
    if (signature !== expectedSig) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch (e) {
    return null;
  }
}

// Logger endpoint
app.post('/api/logs', (req, res) => {
  const { action, newState } = req.body;
  const timestamp = new Date().toISOString();
  const logMessage = `[${timestamp}] ACTION: ${action?.type} | Action: ${JSON.stringify(action)} | New State: ${JSON.stringify(newState)}\n`;

  try {
    fs.appendFileSync(path.join(__dirname, 'app.log'), logMessage);
    res.status(200).json({ success: true });
  } catch (err) {
    console.error('Failed to write to app.log:', err);
    res.status(500).json({ error: 'Failed to write log' });
  }
});

// Nodemailer transporter
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

// Send OTP endpoint
app.post('/api/auth/send-otp', async (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ error: 'Email is required' });
  }

  const code = Math.floor(100000 + Math.random() * 900000).toString();
  otps[email] = {
    code,
    expires: Date.now() + 5 * 60 * 1000,
  };

  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: email,
    subject: 'Your Otloha Verification Code',
    text: `Your verification code is: ${code}. It is valid for 5 minutes.`,
    html: `<p>Your verification code is: <strong>${code}</strong></p><p>It is valid for 5 minutes.</p>`,
  };

  try {
    await transporter.sendMail(mailOptions);
    res.json({ success: true });
  } catch (error) {
    console.error('Failed to send email:', error);
    res.status(500).json({ error: 'Failed to send verification code' });
  }
});

// Verify OTP endpoint
app.post('/api/auth/verify-otp', (req, res) => {
  const { email, code } = req.body;
  if (!email || !code) {
    return res.status(400).json({ error: 'Email and code are required' });
  }

  const record = otps[email];
  if (!record) {
    return res.status(400).json({ error: 'No verification code sent to this email' });
  }

  if (Date.now() > record.expires) {
    delete otps[email];
    return res.status(400).json({ error: 'Verification code expired' });
  }

  if (record.code !== code.trim()) {
    return res.status(400).json({ error: 'Invalid verification code' });
  }

  delete otps[email];
  res.json({ success: true });
});

// Forgot password endpoint
app.post('/api/auth/forgot-password', async (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ error: 'Email is required' });
  }
  const token = signToken({ email, exp: Date.now() + 60 * 60 * 1000, purpose: 'reset' });
  const origin = req.headers.origin || (req.get('host') && req.get('host').includes('localhost') ? 'http://localhost:3000' : 'https://otloha-app-185798045507.us-central1.run.app');
  const resetLink = `${origin}/reset-password?token=${token}`;

  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: email,
    subject: 'Reset Password Request',
    text: `To reset your password, please click the following link: ${resetLink}. It is valid for 1 hour.`,
    html: `<p>To reset your password, please click the following link:</p><p><a href="${resetLink}">${resetLink}</a></p><p>It is valid for 1 hour.</p>`,
  };

  try {
    await transporter.sendMail(mailOptions);
    res.json({ success: true });
  } catch (error) {
    console.error('Failed to send reset email:', error);
    res.status(500).json({ error: 'Failed to send reset email' });
  }
});

// Reset password endpoint
app.post('/api/auth/reset-password', (req, res) => {
  const { token, password } = req.body;
  if (!token || !password) {
    return res.status(400).json({ error: 'Token and password are required' });
  }
  const payload = verifyToken(token);
  if (!payload || payload.purpose !== 'reset') {
    return res.status(400).json({ error: 'Invalid or expired password reset token' });
  }
  res.json({ success: true, email: payload.email });
});

// Public OAuth Client IDs (keeps frontend in sync with .env without exposing secrets)
app.get('/api/auth/config', (req, res) => {
  res.json({
    googleClientId: process.env.GOOGLE_CLIENT_ID || '',
    facebookAppId: process.env.FACEBOOK_APP_ID || '',
    twitterClientId: process.env.TWITTER_CLIENT_ID || '',
  });
});

// Google OAuth Login / Code Exchange
app.post('/api/auth/google-login', async (req, res) => {
  const { code } = req.body;
  if (!code) {
    return res.status(400).json({ error: 'Code is required' });
  }

  const redirectUri = req.body.redirectUri || req.headers.origin || (req.get('host') && req.get('host').includes('localhost') ? 'http://localhost:3000' : 'https://otloha-app-185798045507.us-central1.run.app');
  const tokenUri = process.env.GOOGLE_TOKEN_URI || 'https://oauth2.googleapis.com/token';

  try {
    let tokenRes = await fetch(tokenUri, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID || '',
        client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    // If token exchange failed, try alternate redirectUri (toggle trailing slash)
    if (!tokenRes.ok) {
      const altRedirectUri = redirectUri.endsWith('/') ? redirectUri.slice(0, -1) : `${redirectUri}/`;
      const altTokenRes = await fetch(tokenUri, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          code,
          client_id: process.env.GOOGLE_CLIENT_ID || '',
          client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
          redirect_uri: altRedirectUri,
          grant_type: 'authorization_code',
        }),
      });
      if (altTokenRes.ok) {
        tokenRes = altTokenRes;
      }
    }

    if (!tokenRes.ok) {
      const errorText = await tokenRes.text();
      console.error('Google token exchange error:', errorText);
      return res.status(tokenRes.status).json({ error: 'Failed to exchange Google code' });
    }

    const tokens = await tokenRes.json();

    const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
      },
    });

    if (!profileRes.ok) {
      return res.status(profileRes.status).json({ error: 'Failed to fetch Google profile' });
    }

    const profile = await profileRes.json();
    const userId = profile.email ? profile.email.split('@')[0].replace(/[^a-zA-Z0-9]/g, '').toLowerCase() : `google_${profile.sub}`;

    return res.json({
      registered: false,
      id: userId,
      profile: {
        name: profile.name || '',
        email: profile.email || '',
        avatar: profile.picture || '',
        sub: profile.sub,
      },
    });
  } catch (error) {
    console.error('Google login error:', error);
    res.status(500).json({ error: 'Internal server error during Google login' });
  }
});

// Facebook OAuth Login / Code Exchange
app.post('/api/auth/facebook-login', async (req, res) => {
  const { code, redirectUri: clientRedirectUri } = req.body;

  let accessToken = null;
  const redirectUri = clientRedirectUri || req.headers.origin || (req.get('host') && req.get('host').includes('localhost') ? 'http://localhost:3000' : 'https://otloha-app-185798045507.us-central1.run.app');

  // Try exchanging code with Facebook OAuth
  if (code) {
    try {
      let tokenRes = await fetch('https://graph.facebook.com/v18.0/oauth/access_token?' + new URLSearchParams({
        client_id: process.env.FACEBOOK_APP_ID || '1362513349344023',
        redirect_uri: redirectUri,
        client_secret: process.env.FACEBOOK_APP_SECRET || '',
        code,
      }));

      // If token exchange failed, try alternate redirectUri (toggle trailing slash)
      if (!tokenRes.ok) {
        const altRedirectUri = redirectUri.endsWith('/') ? redirectUri.slice(0, -1) : `${redirectUri}/`;
        const altTokenRes = await fetch('https://graph.facebook.com/v18.0/oauth/access_token?' + new URLSearchParams({
          client_id: process.env.FACEBOOK_APP_ID || '1362513349344023',
          redirect_uri: altRedirectUri,
          client_secret: process.env.FACEBOOK_APP_SECRET || '',
          code,
        }));
        if (altTokenRes.ok) {
          tokenRes = altTokenRes;
        }
      }

      if (tokenRes.ok) {
        const tokenData = await tokenRes.json();
        accessToken = tokenData.access_token;
      } else {
        const errorText = await tokenRes.text();
        console.error('Facebook token exchange error:', errorText);
      }
    } catch (err) {
      console.error('Facebook token exchange request error:', err);
    }
  }

  // Fallback to configured FACEBOOK_ACCESS_TOKEN from .env if needed
  if (!accessToken && process.env.FACEBOOK_ACCESS_TOKEN) {
    console.log('Using configured FACEBOOK_ACCESS_TOKEN from environment');
    accessToken = process.env.FACEBOOK_ACCESS_TOKEN;
  }

  if (!accessToken) {
    return res.status(400).json({ error: 'Failed to obtain Facebook access token' });
  }

  try {
    const profileRes = await fetch('https://graph.facebook.com/me?fields=id,name,email,picture.width(400).height(400)&access_token=' + accessToken);
    if (!profileRes.ok) {
      const errorText = await profileRes.text();
      console.error('Facebook profile fetch error:', errorText);
      return res.status(profileRes.status).json({ error: 'Failed to fetch Facebook profile' });
    }

    const profile = await profileRes.json();
    const userId = profile.email 
      ? profile.email.split('@')[0].replace(/[^a-zA-Z0-9]/g, '').toLowerCase() 
      : (profile.id ? `fb_${profile.id}` : `user_${Date.now()}`);

    return res.json({
      registered: false,
      id: userId,
      profile: {
        name: profile.name || '',
        email: profile.email || '',
        avatar: profile.picture?.data?.url || '',
      },
    });
  } catch (error) {
    console.error('Facebook login error:', error);
    res.status(500).json({ error: 'Internal server error during Facebook login' });
  }
});

// User Data Deletion Request Endpoint
app.post('/api/auth/request-data-deletion', (req, res) => {
  const { email, provider, reason } = req.body;
  if (!email) {
    return res.status(400).json({ error: 'Email is required' });
  }

  const confirmationCode = 'DEL-' + Math.random().toString(36).substring(2, 8).toUpperCase();
  const timestamp = new Date().toISOString();
  const logMessage = `[${timestamp}] DATA_DELETION_REQUEST | Email: ${email} | Provider: ${provider || 'unknown'} | Reason: ${reason || 'N/A'} | ConfirmationCode: ${confirmationCode}\n`;

  try {
    fs.appendFileSync(path.join(__dirname, 'app.log'), logMessage);
  } catch (err) {
    console.error('Failed to log data deletion request:', err);
  }

  res.json({
    success: true,
    confirmationCode,
    message: 'Data deletion request registered successfully. All associated data will be deleted within 30 days.',
  });
});

// Meta / Facebook Data Deletion Callback URL endpoint
app.post('/api/auth/facebook-data-deletion', (req, res) => {
  const confirmationCode = 'FB-DEL-' + Math.random().toString(36).substring(2, 8).toUpperCase();
  const origin = req.headers.origin || (req.get('host') && req.get('host').includes('localhost') ? 'http://localhost:3000' : 'https://otloha-app-185798045507.us-central1.run.app');
  const statusUrl = `${origin}/user-data-deletion?code=${confirmationCode}`;

  const timestamp = new Date().toISOString();
  const logMessage = `[${timestamp}] META_DATA_DELETION_CALLBACK | ConfirmationCode: ${confirmationCode}\n`;
  try {
    fs.appendFileSync(path.join(__dirname, 'app.log'), logMessage);
  } catch (err) {
    console.error('Failed to log Meta data deletion callback:', err);
  }

  res.json({
    url: statusUrl,
    confirmation_code: confirmationCode,
  });
});


// Twitter OAuth Login / Code Exchange with Access & Refresh Token support
let twitterAccessToken = process.env.TWITTER_ACCESS_TOKEN || null;
let twitterRefreshToken = process.env.TWITTER_REFRESH_TOKEN || null;

function getTwitterAuthHeader() {
  return 'Basic ' + Buffer.from(`${process.env.TWITTER_CLIENT_ID || ''}:${process.env.TWITTER_CLIENT_SECRET || ''}`).toString('base64');
}

async function refreshTwitterAccessToken(refreshToken) {
  if (!refreshToken) return null;

  try {
    const refreshRes = await fetch('https://api.twitter.com/2/oauth2/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Authorization': getTwitterAuthHeader(),
      },
      body: new URLSearchParams({
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
        client_id: process.env.TWITTER_CLIENT_ID || '',
      }),
    });

    if (!refreshRes.ok) {
      const errorText = await refreshRes.text();
      console.error('Twitter token refresh error:', errorText);
      return null;
    }

    const tokenData = await refreshRes.json();
    if (tokenData.access_token) {
      twitterAccessToken = tokenData.access_token;
    }
    if (tokenData.refresh_token) {
      twitterRefreshToken = tokenData.refresh_token;
    }
    return tokenData.access_token || null;
  } catch (err) {
    console.error('Twitter token refresh request error:', err);
    return null;
  }
}

app.post('/api/auth/twitter-login', async (req, res) => {
  const { code, codeVerifier, redirectUri: clientRedirectUri, refreshToken: clientRefreshToken } = req.body;

  let accessToken = null;
  let activeRefreshToken = clientRefreshToken || twitterRefreshToken || process.env.TWITTER_REFRESH_TOKEN || null;
  const redirectUri = clientRedirectUri || req.headers.origin || (req.get('host') && req.get('host').includes('localhost') ? 'http://localhost:3000' : 'https://otloha-app-185798045507.us-central1.run.app');
  const authHeader = getTwitterAuthHeader();

  // Try exchanging authorization code with Twitter OAuth 2.0
  if (code && codeVerifier) {
    try {
      let tokenRes = await fetch('https://api.twitter.com/2/oauth2/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Authorization': authHeader,
        },
        body: new URLSearchParams({
          code,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
        }),
      });

      // If token exchange failed, try alternate redirectUri (toggle trailing slash)
      if (!tokenRes.ok) {
        const altRedirectUri = redirectUri.endsWith('/') ? redirectUri.slice(0, -1) : `${redirectUri}/`;
        const altTokenRes = await fetch('https://api.twitter.com/2/oauth2/token', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Authorization': authHeader,
          },
          body: new URLSearchParams({
            code,
            grant_type: 'authorization_code',
            redirect_uri: altRedirectUri,
            code_verifier: codeVerifier,
          }),
        });
        if (altTokenRes.ok) {
          tokenRes = altTokenRes;
        }
      }

      if (tokenRes.ok) {
        const tokenData = await tokenRes.json();
        accessToken = tokenData.access_token || null;
        if (tokenData.refresh_token) {
          activeRefreshToken = tokenData.refresh_token;
        }
      } else {
        const errorText = await tokenRes.text();
        console.error('Twitter token exchange error:', errorText);
      }
    } catch (err) {
      console.error('Twitter token exchange request error:', err);
    }
  }

  // Fallback to configured TWITTER_ACCESS_TOKEN from .env if needed
  if (!accessToken && (twitterAccessToken || process.env.TWITTER_ACCESS_TOKEN)) {
    console.log('Using configured TWITTER_ACCESS_TOKEN from environment');
    accessToken = twitterAccessToken || process.env.TWITTER_ACCESS_TOKEN;
  }

  // If still no access token, attempt refreshing via TWITTER_REFRESH_TOKEN
  if (!accessToken && activeRefreshToken) {
    console.log('Refreshing Twitter access token using refresh token');
    accessToken = await refreshTwitterAccessToken(activeRefreshToken);
  }

  if (!accessToken) {
    return res.status(400).json({ error: 'Failed to obtain Twitter access token' });
  }

  try {
    let profileRes = await fetch('https://api.twitter.com/2/users/me?user.fields=profile_image_url,description', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    // If the access token is expired (401), refresh it using the refresh token and retry once
    if (profileRes.status === 401 && activeRefreshToken) {
      console.log('Twitter access token expired, refreshing with TWITTER_REFRESH_TOKEN');
      const refreshedToken = await refreshTwitterAccessToken(activeRefreshToken);
      if (refreshedToken) {
        accessToken = refreshedToken;
        profileRes = await fetch('https://api.twitter.com/2/users/me?user.fields=profile_image_url,description', {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        });
      }
    }

    if (!profileRes.ok) {
      const errorText = await profileRes.text();
      console.error('Twitter profile fetch error:', errorText);
      return res.status(profileRes.status).json({ error: 'Failed to fetch Twitter profile' });
    }

    const profile = await profileRes.json();
    const userId = profile.data?.username ? profile.data.username.toLowerCase() : `twitter_${profile.data?.id}`;

    return res.json({
      registered: false,
      id: userId,
      profile: {
        name: profile.data?.name || '',
        email: profile.data?.username ? `${profile.data.username}@twitter.com` : '',
        avatar: (profile.data?.profile_image_url || '').replace('_normal', ''),
      },
    });
  } catch (error) {
    console.error('Twitter login error:', error);
    res.status(500).json({ error: 'Internal server error during Twitter login' });
  }
});

// Serve frontend static build
app.use(express.static(path.join(__dirname, 'build')));

app.use((req, res) => {
  res.sendFile(path.join(__dirname, 'build', 'index.html'));
});

app.listen(port, () => {
  console.log(`Server listening on port ${port}`);
});
