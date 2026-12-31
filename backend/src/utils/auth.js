import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { containsNullCharacter } from './validation.js';

const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,30}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BCRYPT_ROUNDS = 10;
const MAX_EMAIL_LENGTH = 254;
export const MAX_PASSWORD_LENGTH = 72;
const MAX_LOGIN_LENGTH = 254;

// Usernames that would collide with frontend routes (e.g. /login, /profile).
// A user with one of these names would have an unreachable public profile.
const RESERVED_USERNAMES = new Set([
    'login',
    'register',
    'profile',
    'discover',
    'followed',
    'stream',
    'how-does-it-work',
    'settings',
    'admin',
    'api'
]);

function getJwtSecret() {
    const secret = process.env.JWT_SECRET;
    if (!secret && process.env.NODE_ENV !== 'test') {
        throw new Error('JWT_SECRET is not configured');
    }
    return secret || 'test-secret';
}

export function validateRegister({ username, email, password }) {
    const errors = {};

    if (typeof username !== 'string' || !USERNAME_REGEX.test(username)) {
        errors.username = 'Username must be 3-30 characters and contain only letters, numbers, and underscores';
    } else if (RESERVED_USERNAMES.has(username.toLowerCase())) {
        errors.username = 'This username is reserved';
    }

    if (typeof email !== 'string' || containsNullCharacter(email)
        || email.length > MAX_EMAIL_LENGTH || !EMAIL_REGEX.test(email)) {
        errors.email = 'A valid email is required';
    }

    if (typeof password !== 'string' || password.length < 8 || password.length > MAX_PASSWORD_LENGTH) {
        errors.password = `Password must be between 8 and ${MAX_PASSWORD_LENGTH} characters`;
    }

    return {
        ok: Object.keys(errors).length === 0,
        errors
    };
}

export function validateLogin({ login, password }) {
    const errors = {};

    if (!login || typeof login !== 'string' || login.trim().length === 0) {
        errors.login = 'Username or email is required';
    } else if (containsNullCharacter(login)) {
        // PostgreSQL text columns reject NUL bytes, so a null character used
        // to reach the database and answer 500 instead of 400 (D24).
        errors.login = 'Username or email contains invalid characters';
    } else if (login.length > MAX_LOGIN_LENGTH) {
        errors.login = `Username or email must be at most ${MAX_LOGIN_LENGTH} characters`;
    }

    if (!password || typeof password !== 'string' || password.length === 0) {
        errors.password = 'Password is required';
    } else if (password.length > 1024) {
        errors.password = 'Password is too long';
    }

    return {
        ok: Object.keys(errors).length === 0,
        errors
    };
}

export function normalizeEmail(email) {
    return email.trim().toLowerCase();
}

export async function hashPassword(password) {
    return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function comparePassword(password, hash) {
    return bcrypt.compare(password, hash);
}

export function signToken(userId) {
    return jwt.sign(
        { userId },
        getJwtSecret(),
        { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );
}

export function verifyToken(token) {
    return jwt.verify(token, getJwtSecret());
}

export function sanitizeUser(row) {
    if (!row) {
        return null;
    }

    const user = { ...row };
    delete user.password_hash;
    return user;
}
