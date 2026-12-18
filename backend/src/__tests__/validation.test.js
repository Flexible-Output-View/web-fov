import {
    containsNullCharacter,
    parseDatabaseId,
    sanitizeText,
    validateImageDataUrl,
    ALLOWED_IMAGE_TYPES
} from '../utils/validation.js';

const MB = 1024 * 1024;
const toDataUrl = (mime, bytes) => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;

const PNG_BYTES = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];
const JPEG_BYTES = [0xFF, 0xD8, 0xFF, 0xE0, 0, 0];
const GIF_BYTES = [...Buffer.from('GIF89a'), 0, 0];
const WEBP_BYTES = [...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBP'), 0];

describe('parseDatabaseId', () => {
    test('parses string and number ids, trimming surrounding spaces', () => {
        expect(parseDatabaseId('42')).toBe(42);
        expect(parseDatabaseId(42)).toBe(42);
        expect(parseDatabaseId(' 7 ')).toBe(7);
        expect(parseDatabaseId('0')).toBe(0);
        expect(parseDatabaseId('2147483647')).toBe(2147483647);
    });

    test('returns null for anything above the PostgreSQL integer range', () => {
        expect(parseDatabaseId('2147483648')).toBeNull();
        expect(parseDatabaseId(2147483648)).toBeNull();
        expect(parseDatabaseId('999999999999999999999')).toBeNull();
    });

    test('returns null for non-numeric text', () => {
        expect(parseDatabaseId('')).toBeNull();
        expect(parseDatabaseId('abc')).toBeNull();
        expect(parseDatabaseId('12a')).toBeNull();
        expect(parseDatabaseId('-1')).toBeNull();
        expect(parseDatabaseId('1.5')).toBeNull();
        expect(parseDatabaseId(Number.NaN)).toBeNull();
    });

    test('returns null for non-string, non-number inputs', () => {
        expect(parseDatabaseId(null)).toBeNull();
        expect(parseDatabaseId(undefined)).toBeNull();
        expect(parseDatabaseId({})).toBeNull();
        expect(parseDatabaseId(['42'])).toBeNull();
        expect(parseDatabaseId(true)).toBeNull();
    });
});

describe('containsNullCharacter', () => {
    test('detects NUL bytes in strings only', () => {
        expect(containsNullCharacter('a\u0000b')).toBe(true);
        expect(containsNullCharacter('\u0000')).toBe(true);
        expect(containsNullCharacter('ordinary text')).toBe(false);
        expect(containsNullCharacter('')).toBe(false);
        expect(containsNullCharacter(null)).toBe(false);
        expect(containsNullCharacter(42)).toBe(false);
    });
});

describe('sanitizeText', () => {
    test('rejects non-string values', () => {
        expect(sanitizeText(42)).toEqual({ error: 'must be a string' });
        expect(sanitizeText(['a'])).toEqual({ error: 'must be a string' });
        expect(sanitizeText({ $ne: '' })).toEqual({ error: 'must be a string' });
    });

    test('trims and keeps ordinary text, emoji and accents untouched', () => {
        expect(sanitizeText('  Salut à tous 👋🏽  ')).toEqual({ value: 'Salut à tous 👋🏽' });
    });

    test('keeps SQL and HTML-looking text as plain data', () => {
        const text = "'; DROP TABLE users; -- <script>alert(1)</script>";
        expect(sanitizeText(text)).toEqual({ value: text });
    });

    test('removes control characters and bidi overrides', () => {
        expect(sanitizeText('a\u0000b\u0007c\u202Ed\u2066e\u007F')).toEqual({ value: 'abcde' });
    });

    test('flattens line breaks unless multiline is allowed', () => {
        expect(sanitizeText('one\ntwo\r\nthree\tfour')).toEqual({ value: 'one two three four' });
        expect(sanitizeText('one\r\ntwo\rthree', { multiline: true })).toEqual({ value: 'one\ntwo\nthree' });
    });

    test('normalises to NFC before measuring length', () => {
        const decomposed = 'é';
        expect(sanitizeText(decomposed, { maxLength: 1 })).toEqual({ value: 'é' });
    });

    test('enforces required and maxLength after cleaning', () => {
        expect(sanitizeText(' \u0000 ', { required: true })).toEqual({ error: 'is required' });
        expect(sanitizeText('abcd', { maxLength: 3 })).toEqual({ error: 'must be at most 3 characters' });
        expect(sanitizeText('', {})).toEqual({ value: '' });
    });
});

describe('validateImageDataUrl', () => {
    test('accepts an empty string as "no image"', () => {
        expect(validateImageDataUrl('', { maxBytes: MB })).toEqual({ value: '' });
    });

    test.each([
        ['image/png', PNG_BYTES],
        ['image/jpeg', JPEG_BYTES],
        ['image/gif', GIF_BYTES],
        ['image/webp', WEBP_BYTES]
    ])('accepts a real %s', (mime, bytes) => {
        const url = toDataUrl(mime, bytes);
        expect(validateImageDataUrl(url, { maxBytes: MB })).toEqual({ value: url });
    });

    test('only allows raster formats', () => {
        expect(ALLOWED_IMAGE_TYPES).not.toContain('image/svg+xml');
        const svg = toDataUrl('image/svg+xml', Buffer.from('<svg onload="alert(1)"/>'));
        expect(validateImageDataUrl(svg, { maxBytes: MB }).error).toMatch(/must be a base64 image data URL|type must be/);
        const bmp = toDataUrl('image/bmp', [0x42, 0x4D, 0, 0]);
        expect(validateImageDataUrl(bmp, { maxBytes: MB }).error).toMatch(/^type must be one of/);
    });

    test('rejects non-string values', () => {
        expect(validateImageDataUrl(null, { maxBytes: MB })).toEqual({ error: 'must be a string' });
    });

    test.each([
        'https://evil.example/track.png',
        'javascript:alert(1)',
        'data:text/html;base64,PHNjcmlwdD4=',
        'data:image/png,not-base64',
        'data:image/png;base64,AAAA) , url(https://evil.example/x',
        `${toDataUrl('image/png', PNG_BYTES)}"`
    ])('rejects %s', (input) => {
        expect(validateImageDataUrl(input, { maxBytes: MB })).toEqual({ error: 'must be a base64 image data URL' });
    });

    test('rejects content that does not match the declared type', () => {
        const disguised = toDataUrl('image/png', Buffer.from('<?php system($_GET[0]); ?>'));
        expect(validateImageDataUrl(disguised, { maxBytes: MB })).toEqual({
            error: 'content does not match its declared image type'
        });
        const jpegAsPng = toDataUrl('image/png', JPEG_BYTES);
        expect(validateImageDataUrl(jpegAsPng, { maxBytes: MB }).error).toBe('content does not match its declared image type');
    });

    test('rejects images over the size limit', () => {
        const big = toDataUrl('image/png', [...PNG_BYTES, ...new Array(2000).fill(0)]);
        expect(validateImageDataUrl(big, { maxBytes: 1024 }).error).toBe('must be at most 1 KB');
        const justOver = toDataUrl('image/png', [...PNG_BYTES, ...new Array(1020).fill(0)]);
        expect(validateImageDataUrl(justOver, { maxBytes: 1024 }).error).toBe('must be at most 1 KB');
        const huge = `data:image/png;base64,${'A'.repeat(4 * MB)}`;
        expect(validateImageDataUrl(huge, { maxBytes: MB }).error).toBe('must be at most 1 MB');
    });
});
