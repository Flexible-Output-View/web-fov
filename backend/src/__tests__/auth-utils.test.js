import jwt from 'jsonwebtoken';
import {
    validateRegister,
    validateLogin,
    normalizeEmail,
    hashPassword,
    comparePassword,
    signToken,
    verifyToken,
    sanitizeUser
} from '../utils/auth.js';

describe('Auth utilities', () => {
    beforeEach(() => {
        process.env.NODE_ENV = 'test';
        process.env.JWT_SECRET = 'unit-test-secret';
        process.env.JWT_EXPIRES_IN = '1h';
    });

    test('validates valid registration and login input', () => {
        expect(validateRegister({ username: 'alice_1', email: 'alice@example.com', password: 'secret123' })).toEqual({ ok: true, errors: {} });
        expect(validateLogin({ login: 'alice', password: 'secret123' })).toEqual({ ok: true, errors: {} });
    });

    test('reports each invalid registration field', () => {
        const result = validateRegister({ username: 'a!', email: 'invalid', password: 'short' });

        expect(result.ok).toBe(false);
        expect(result.errors).toEqual(expect.objectContaining({ username: expect.any(String), email: expect.any(String), password: expect.any(String) }));
    });

    test('rejects non-string registration fields instead of coercing them', () => {
        const result = validateRegister({
            username: ['alice'],
            email: ['alice@example.com'],
            password: ['secret123', 'x']
        });

        expect(result.ok).toBe(false);
        expect(Object.keys(result.errors).sort()).toEqual(['email', 'password', 'username']);
    });

    test('rejects overly long emails and passwords', () => {
        const result = validateRegister({
            username: 'alice',
            email: `${'a'.repeat(250)}@example.com`,
            password: 'p'.repeat(73)
        });

        expect(result.errors).toEqual({
            email: 'A valid email is required',
            password: 'Password must be between 8 and 72 characters'
        });
    });

    test('rejects reserved usernames on registration', () => {
        for (const username of ['login', 'PROFILE', 'register', 'how-does-it-work']) {
            const result = validateRegister({ username, email: 'alice@example.com', password: 'secret123' });
            expect(result.ok).toBe(false);
            expect(result.errors.username).toEqual(expect.any(String));
        }
    });

    test('rejects oversized login fields', () => {
        expect(validateLogin({ login: 'a'.repeat(255), password: 'p'.repeat(1025) })).toEqual({
            ok: false,
            errors: {
                login: 'Username or email must be at most 254 characters',
                password: 'Password is too long'
            }
        });
    });

    test('reports each invalid login field', () => {
        expect(validateLogin({ login: '', password: '' })).toEqual({
            ok: false,
            errors: { login: 'Username or email is required', password: 'Password is required' }
        });
    });

    test('rejects null characters before they reach PostgreSQL', () => {
        expect(validateLogin({ login: 'alice\u0000', password: 'secret123' })).toEqual({
            ok: false,
            errors: { login: 'Username or email contains invalid characters' }
        });

        const registration = validateRegister({
            username: 'alice',
            email: 'alice\u0000@example.com',
            password: 'secret123'
        });
        expect(registration.ok).toBe(false);
        expect(registration.errors.email).toBe('A valid email is required');
    });

    test('normalizes email addresses', () => {
        expect(normalizeEmail('  Alice@EXAMPLE.COM ')).toBe('alice@example.com');
    });

    test('hashes and compares passwords', async () => {
        const hash = await hashPassword('secret123');

        await expect(comparePassword('secret123', hash)).resolves.toBe(true);
        await expect(comparePassword('wrong', hash)).resolves.toBe(false);
    });

    test('signs a verifiable token with the user id and expiry', () => {
        const token = signToken(42);
        const payload = jwt.verify(token, 'unit-test-secret');

        expect(payload.userId).toBe(42);
        expect(payload.exp).toBeGreaterThan(payload.iat);
    });

    test('verifies a signed token and rejects tampered ones', () => {
        const token = signToken(7);

        expect(verifyToken(token).userId).toBe(7);
        expect(() => verifyToken('not-a-token')).toThrow();
    });

    test('sanitizes the password hash', () => {
        expect(sanitizeUser({ id: 1, username: 'alice', password_hash: 'secret' })).toEqual({ id: 1, username: 'alice' });
        expect(sanitizeUser(null)).toBeNull();
    });
});