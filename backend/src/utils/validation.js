// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
// eslint-disable-next-line no-control-regex
const LINE_BREAKS_AND_TABS = /[\u0009\u000A\u000D]/g;
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;

const ID_REGEX = /^[A-Za-z0-9_-]{1,120}$/;

// PostgreSQL `integer` columns (category and stream numbers) cannot store a
// value above 2^31 - 1. Passing a larger number should be treated as "nothing
// exists here", not as a database failure (debt item D24).
const MAX_DATABASE_ID = 2147483647;

export function parseDatabaseId(input) {
    if (typeof input !== 'string' && typeof input !== 'number') {
        return null;
    }

    const text = String(input).trim();
    if (!/^\d+$/.test(text)) {
        return null;
    }

    const value = Number(text);
    if (!Number.isSafeInteger(value) || value < 0 || value > MAX_DATABASE_ID) {
        return null;
    }
    return value;
}

export function containsNullCharacter(input) {
    return typeof input === 'string' && input.includes('\u0000');
}

export function sanitizeId(input) {
    if (typeof input !== 'string') {
        return null;
    }
    const trimmed = input.trim();
    return ID_REGEX.test(trimmed) ? trimmed : null;
}

export function sanitizeText(input, { maxLength, multiline = false, required = false } = {}) {
    if (typeof input !== 'string') {
        return { error: 'must be a string' };
    }

    let value = input.normalize('NFC')
        .replace(/\r\n?/g, '\n')
        .replace(CONTROL_CHARS, '')
        .replace(BIDI_CONTROLS, '');

    if (!multiline) {
        value = value.replace(LINE_BREAKS_AND_TABS, ' ');
    }

    value = value.trim();

    if (required && value.length === 0) {
        return { error: 'is required' };
    }
    if (maxLength !== undefined && value.length > maxLength) {
        return { error: `must be at most ${maxLength} characters` };
    }

    return { value };
}
const IMAGE_SIGNATURES = {
    'image/png': (b) => b.length >= 8
        && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47
        && b[4] === 0x0D && b[5] === 0x0A && b[6] === 0x1A && b[7] === 0x0A,
    'image/jpeg': (b) => b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF,
    'image/gif': (b) => b.length >= 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString('latin1')),
    'image/webp': (b) => b.length >= 12
        && b.subarray(0, 4).toString('latin1') === 'RIFF'
        && b.subarray(8, 12).toString('latin1') === 'WEBP'
};

export const ALLOWED_IMAGE_TYPES = Object.keys(IMAGE_SIGNATURES);

function formatSize(bytes) {
    return bytes >= 1024 * 1024
        ? `${Math.round(bytes / 1024 / 1024)} MB`
        : `${Math.round(bytes / 1024)} KB`;
}

const DATA_URL_REGEX = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/]+={0,2})$/;

export function validateImageDataUrl(input, { maxBytes }) {
    if (typeof input !== 'string') {
        return { error: 'must be a string' };
    }
    if (input === '') {
        return { value: '' };
    }
    if (input.length > Math.ceil(maxBytes / 3) * 4 + 64) {
        return { error: `must be at most ${formatSize(maxBytes)}` };
    }

    const match = DATA_URL_REGEX.exec(input);
    if (!match) {
        return { error: 'must be a base64 image data URL' };
    }

    const [, mimeType, base64] = match;
    const hasSignature = IMAGE_SIGNATURES[mimeType];
    if (!hasSignature) {
        return { error: `type must be one of: ${ALLOWED_IMAGE_TYPES.join(', ')}` };
    }

    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length > maxBytes) {
        return { error: `must be at most ${formatSize(maxBytes)}` };
    }
    if (!hasSignature(bytes)) {
        return { error: 'content does not match its declared image type' };
    }

    return { value: input };
}
