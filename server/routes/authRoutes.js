import express from 'express';
import {
  buildOtpAuthUri,
  createOpaqueToken,
  generateRecoveryCodes,
  generateTotpSecret,
  hashPassword,
  hashToken,
  parseCookies,
  verifyPassword,
  verifyTotpCode
} from '../security.js';
import { recordAuditLog } from '../db.js';

export const OWNER_SESSION_COOKIE = 'freshveg_owner_session';

export function extractOwnerSessionToken(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  if (cookies[OWNER_SESSION_COOKIE]) return cookies[OWNER_SESSION_COOKIE];
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return null;
}

export function setOwnerSessionCookie(res, rawToken) {
  res.cookie(OWNER_SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 24 * 60 * 60 * 1000
  });
}

export function clearOwnerSessionCookie(res) {
  res.clearCookie(OWNER_SESSION_COOKIE, { path: '/' });
}

/**
 * Strict server-side authorization middleware verifying an active, fully authenticated
 * single-owner session directly from the database.
 */
export function createRequireOwnerAuth(db) {
  return function requireOwnerAuth(req, res, next) {
    const rawToken = extractOwnerSessionToken(req);
    if (!rawToken) {
      return res.status(401).json({ error: 'Owner authentication required.' });
    }
    const tokenHash = hashToken(rawToken);
    const now = new Date().toISOString();
    const row = db.prepare(`
      SELECT s.id AS session_id, s.two_factor_verified, s.expires_at,
             o.id AS owner_id, o.username, o.email, o.display_name, o.totp_enabled
      FROM owner_sessions s
      JOIN owner_account o ON o.id = s.owner_id
      WHERE s.id = ? AND o.id = 1 AND s.expires_at > ?
    `).get(tokenHash, now);

    if (!row) {
      return res.status(401).json({ error: 'Invalid or expired owner session.' });
    }
    if (row.totp_enabled && !row.two_factor_verified) {
      return res.status(403).json({
        error: 'Two-factor authentication verification required.',
        requiresTwoFactor: true
      });
    }

    req.owner = {
      id: row.owner_id,
      username: row.username,
      email: row.email,
      displayName: row.display_name,
      totpEnabled: Boolean(row.totp_enabled),
      sessionId: row.session_id
    };
    return next();
  };
}

export function createAuthRouter(db) {
  const router = express.Router();
  const requireOwnerAuth = createRequireOwnerAuth(db);

  // Explicitly deny any attempt to register additional admins
  router.post('/register', (_req, res) => {
    return res.status(403).json({ error: 'Public admin registration is disabled. Single designated owner only.' });
  });

  router.get('/session', (req, res) => {
    const rawToken = extractOwnerSessionToken(req);
    if (!rawToken) return res.json({ authenticated: false });

    const tokenHash = hashToken(rawToken);
    const now = new Date().toISOString();
    const row = db.prepare(`
      SELECT s.two_factor_verified, o.username, o.email, o.display_name, o.totp_enabled
      FROM owner_sessions s
      JOIN owner_account o ON o.id = s.owner_id
      WHERE s.id = ? AND o.id = 1 AND s.expires_at > ?
    `).get(tokenHash, now);

    if (!row) return res.json({ authenticated: false });

    if (row.totp_enabled && !row.two_factor_verified) {
      return res.json({
        authenticated: false,
        requiresTwoFactor: true,
        username: row.username
      });
    }

    return res.json({
      authenticated: true,
      owner: {
        username: row.username,
        email: row.email,
        displayName: row.display_name,
        totpEnabled: Boolean(row.totp_enabled)
      }
    });
  });

  router.post('/login', (req, res) => {
    const { identifier, password } = req.body || {};
    if (!identifier || !password) {
      return res.status(400).json({ error: 'Username/email and password are required.' });
    }

    const owner = db.prepare('SELECT * FROM owner_account WHERE id = 1').get();
    if (!owner) {
      return res.status(500).json({ error: 'Owner account is not configured.' });
    }

    const nowMs = Date.now();
    if (owner.locked_until && new Date(owner.locked_until).getTime() > nowMs) {
      return res.status(429).json({ error: 'Too many failed login attempts. Try again in a few minutes.' });
    }

    const cleanId = String(identifier).trim().toLowerCase();
    const matchesIdentity =
      cleanId === owner.username.toLowerCase() || cleanId === owner.email.toLowerCase();
    const matchesPassword = matchesIdentity && verifyPassword(password, owner.password_hash);

    if (!matchesPassword) {
      const nextAttempts = owner.failed_login_attempts + 1;
      const lockedUntil = nextAttempts >= 5 ? new Date(nowMs + 5 * 60 * 1000).toISOString() : null;
      db.prepare('UPDATE owner_account SET failed_login_attempts = ?, locked_until = ? WHERE id = 1').run(
        nextAttempts,
        lockedUntil
      );
      recordAuditLog(db, {
        action: 'OWNER_LOGIN_FAILED',
        entityType: 'owner_session',
        entityId: '1',
        updatedValue: { identifier: cleanId, attempt: nextAttempts },
        performedBy: cleanId || 'unknown',
        ipAddress: req.ip
      });
      return res.status(401).json({ error: 'Invalid owner credentials.' });
    }

    db.prepare('UPDATE owner_account SET failed_login_attempts = 0, locked_until = NULL WHERE id = 1').run();

    const { raw, hash } = createOpaqueToken(32);
    const now = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
    const twoFactorVerified = owner.totp_enabled ? 0 : 1;

    db.prepare(`
      INSERT INTO owner_sessions (id, owner_id, two_factor_verified, ip_address, user_agent, created_at, expires_at)
      VALUES (?, 1, ?, ?, ?, ?, ?)
    `).run(hash, twoFactorVerified, req.ip || '', req.headers['user-agent'] || '', now, expiresAt);

    setOwnerSessionCookie(res, raw);

    if (owner.totp_enabled) {
      return res.json({
        authenticated: false,
        requiresTwoFactor: true,
        message: 'Enter the 6-digit authenticator code to complete sign-in.'
      });
    }

    recordAuditLog(db, {
      action: 'OWNER_LOGIN_SUCCESS',
      entityType: 'owner_session',
      entityId: '1',
      performedBy: owner.username,
      ipAddress: req.ip
    });

    return res.json({
      authenticated: true,
      requiresTwoFactor: false,
      owner: {
        username: owner.username,
        email: owner.email,
        displayName: owner.display_name,
        totpEnabled: Boolean(owner.totp_enabled)
      }
    });
  });

  router.post('/verify-2fa', (req, res) => {
    const rawToken = extractOwnerSessionToken(req);
    if (!rawToken) {
      return res.status(401).json({ error: 'Pending login session not found.' });
    }
    const { code } = req.body || {};
    const tokenHash = hashToken(rawToken);
    const now = new Date().toISOString();

    const session = db.prepare('SELECT * FROM owner_sessions WHERE id = ? AND expires_at > ?').get(tokenHash, now);
    const owner = db.prepare('SELECT * FROM owner_account WHERE id = 1').get();
    if (!session || !owner) {
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }

    let valid = verifyTotpCode(owner.totp_secret, code);
    let usedRecovery = false;

    if (!valid && code) {
      // Allow emergency one-time recovery code as 2FA fallback
      const hashes = JSON.parse(owner.recovery_code_hashes || '[]');
      const idx = hashes.findIndex((h) => verifyPassword(String(code).trim().toUpperCase(), h));
      if (idx !== -1) {
        valid = true;
        usedRecovery = true;
        hashes.splice(idx, 1);
        db.prepare('UPDATE owner_account SET recovery_code_hashes = ?, updated_at = ? WHERE id = 1').run(
          JSON.stringify(hashes),
          now
        );
      }
    }

    if (!valid) {
      return res.status(401).json({ error: 'Invalid 2FA verification code.' });
    }

    db.prepare('UPDATE owner_sessions SET two_factor_verified = 1 WHERE id = ?').run(tokenHash);
    recordAuditLog(db, {
      action: usedRecovery ? 'OWNER_2FA_RECOVERY_LOGIN' : 'OWNER_2FA_VERIFIED',
      entityType: 'owner_session',
      entityId: '1',
      performedBy: owner.username,
      ipAddress: req.ip
    });

    return res.json({
      authenticated: true,
      owner: {
        username: owner.username,
        email: owner.email,
        displayName: owner.display_name,
        totpEnabled: Boolean(owner.totp_enabled)
      }
    });
  });

  router.post('/logout', (req, res) => {
    const rawToken = extractOwnerSessionToken(req);
    if (rawToken) {
      db.prepare('DELETE FROM owner_sessions WHERE id = ?').run(hashToken(rawToken));
    }
    clearOwnerSessionCookie(res);
    return res.json({ success: true });
  });

  // Password recovery using one-time recovery code
  router.post('/recover-password', (req, res) => {
    const { identifier, recoveryCode, newPassword } = req.body || {};
    if (!identifier || !recoveryCode || !newPassword) {
      return res.status(400).json({ error: 'Identifier, recovery code, and new password are required.' });
    }
    if (String(newPassword).length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters long.' });
    }

    const owner = db.prepare('SELECT * FROM owner_account WHERE id = 1').get();
    if (!owner) return res.status(500).json({ error: 'Owner account not found.' });

    const cleanId = String(identifier).trim().toLowerCase();
    if (cleanId !== owner.username.toLowerCase() && cleanId !== owner.email.toLowerCase()) {
      return res.status(401).json({ error: 'Invalid recovery details.' });
    }

    const hashes = JSON.parse(owner.recovery_code_hashes || '[]');
    const normalizedCode = String(recoveryCode).trim().toUpperCase();
    const matchIndex = hashes.findIndex((h) => verifyPassword(normalizedCode, h));
    if (matchIndex === -1) {
      return res.status(401).json({ error: 'Invalid or already used recovery code.' });
    }

    hashes.splice(matchIndex, 1);
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE owner_account
      SET password_hash = ?, recovery_code_hashes = ?, failed_login_attempts = 0, locked_until = NULL, updated_at = ?
      WHERE id = 1
    `).run(hashPassword(newPassword), JSON.stringify(hashes), now);

    // Revoke all existing sessions on password recovery
    db.prepare('DELETE FROM owner_sessions WHERE owner_id = 1').run();
    clearOwnerSessionCookie(res);

    recordAuditLog(db, {
      action: 'OWNER_PASSWORD_RECOVERED',
      entityType: 'owner_account',
      entityId: '1',
      updatedValue: { remainingRecoveryCodes: hashes.length },
      performedBy: owner.username,
      ipAddress: req.ip
    });

    return res.json({
      success: true,
      remainingRecoveryCodes: hashes.length,
      message: 'Password reset successful. Please sign in with your new password.'
    });
  });

  // Owner Security Settings (authenticated owner only)
  router.get('/security-status', requireOwnerAuth, (_req, res) => {
    const owner = db.prepare('SELECT username, email, display_name, totp_secret, totp_enabled, recovery_code_hashes FROM owner_account WHERE id = 1').get();
    const hashes = JSON.parse(owner.recovery_code_hashes || '[]');
    return res.json({
      username: owner.username,
      email: owner.email,
      displayName: owner.display_name,
      totpEnabled: Boolean(owner.totp_enabled),
      totpSecret: owner.totp_enabled ? undefined : owner.totp_secret,
      otpAuthUri: owner.totp_enabled
        ? undefined
        : buildOtpAuthUri({ secret: owner.totp_secret, accountName: owner.email }),
      remainingRecoveryCodes: hashes.length
    });
  });

  router.post('/change-password', requireOwnerAuth, (req, res) => {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword || String(newPassword).length < 8) {
      return res.status(400).json({ error: 'Current password and new password (8+ chars) are required.' });
    }
    const owner = db.prepare('SELECT * FROM owner_account WHERE id = 1').get();
    if (!verifyPassword(currentPassword, owner.password_hash)) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE owner_account SET password_hash = ?, updated_at = ? WHERE id = 1').run(
      hashPassword(newPassword),
      now
    );
    recordAuditLog(db, {
      action: 'OWNER_PASSWORD_CHANGED',
      entityType: 'owner_account',
      entityId: '1',
      performedBy: req.owner.username,
      ipAddress: req.ip
    });
    return res.json({ success: true });
  });

  router.post('/2fa/setup', requireOwnerAuth, (req, res) => {
    const secret = generateTotpSecret();
    const now = new Date().toISOString();
    db.prepare('UPDATE owner_account SET totp_secret = ?, totp_enabled = 0, updated_at = ? WHERE id = 1').run(
      secret,
      now
    );
    return res.json({
      totpSecret: secret,
      otpAuthUri: buildOtpAuthUri({ secret, accountName: req.owner.email })
    });
  });

  router.post('/2fa/enable', requireOwnerAuth, (req, res) => {
    const { code } = req.body || {};
    const owner = db.prepare('SELECT * FROM owner_account WHERE id = 1').get();
    if (!owner.totp_secret || !verifyTotpCode(owner.totp_secret, code)) {
      return res.status(400).json({ error: 'Invalid authenticator code. Please verify your app clock and try again.' });
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE owner_account SET totp_enabled = 1, updated_at = ? WHERE id = 1').run(now);
    db.prepare('UPDATE owner_sessions SET two_factor_verified = 1 WHERE id = ?').run(req.owner.sessionId);
    recordAuditLog(db, {
      action: 'OWNER_2FA_ENABLED',
      entityType: 'owner_account',
      entityId: '1',
      performedBy: req.owner.username,
      ipAddress: req.ip
    });
    return res.json({ success: true, totpEnabled: true });
  });

  router.post('/2fa/disable', requireOwnerAuth, (req, res) => {
    const { password } = req.body || {};
    const owner = db.prepare('SELECT * FROM owner_account WHERE id = 1').get();
    if (!verifyPassword(password, owner.password_hash)) {
      return res.status(401).json({ error: 'Invalid password.' });
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE owner_account SET totp_enabled = 0, updated_at = ? WHERE id = 1').run(now);
    recordAuditLog(db, {
      action: 'OWNER_2FA_DISABLED',
      entityType: 'owner_account',
      entityId: '1',
      performedBy: req.owner.username,
      ipAddress: req.ip
    });
    return res.json({ success: true, totpEnabled: false });
  });

  router.post('/recovery-codes/regenerate', requireOwnerAuth, (req, res) => {
    const { plain, hashes } = generateRecoveryCodes(6);
    const now = new Date().toISOString();
    db.prepare('UPDATE owner_account SET recovery_code_hashes = ?, updated_at = ? WHERE id = 1').run(
      JSON.stringify(hashes),
      now
    );
    recordAuditLog(db, {
      action: 'OWNER_RECOVERY_CODES_REGENERATED',
      entityType: 'owner_account',
      entityId: '1',
      performedBy: req.owner.username,
      ipAddress: req.ip
    });
    return res.json({ recoveryCodes: plain });
  });

  return router;
}
