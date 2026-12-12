import { jest } from '@jest/globals';

const dbQuery = jest.fn();

jest.unstable_mockModule('../db.js', () => ({ default: { query: dbQuery } }));

const { ensureSchema, removeInvalidImages } = await import('../schema.js');

describe('schema', () => {
    beforeEach(() => {
        dbQuery.mockReset();
        dbQuery.mockResolvedValue([]);
    });

    test('ensureSchema creates the tables and cleans stored images', async () => {
        await ensureSchema();

        const statements = dbQuery.mock.calls.map(([sql]) => sql);
        expect(statements.some((sql) => /CREATE TABLE IF NOT EXISTS stream_settings/.test(sql))).toBe(true);
        expect(statements.filter((sql) => /^UPDATE/.test(sql))).toHaveLength(3);
    });

    test('removeInvalidImages nulls every image that is not a base64 raster data URL', async () => {
        await removeInvalidImages();

        expect(dbQuery.mock.calls.map(([sql]) => sql)).toEqual([
            'UPDATE users SET avatar_url = NULL WHERE avatar_url IS NOT NULL AND avatar_url !~ ?',
            'UPDATE users SET banner_url = NULL WHERE banner_url IS NOT NULL AND banner_url !~ ?',
            'UPDATE stream_settings SET thumbnail_url = NULL WHERE thumbnail_url IS NOT NULL AND thumbnail_url !~ ?'
        ]);

        const pattern = new RegExp(dbQuery.mock.calls[0][1][0]);
        expect(pattern.test('data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==')).toBe(true);
        expect(pattern.test('data:image/jpeg;base64,/9j/4AAQSkZJRg==')).toBe(true);
        expect(pattern.test('data:image/gif;base64,R0lGODlhAQABAAAAACw=')).toBe(true);
        expect(pattern.test('data:image/webp;base64,UklGRiQAAABXRUJQ')).toBe(true);
        expect(pattern.test('https://evil.example/track.png')).toBe(false);
        expect(pattern.test('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
        expect(pattern.test('data:image/png;base64,PD9waHA=')).toBe(false);
        expect(pattern.test('data:image/png;base64,iVBORw0KGgo) , url(https://evil.example/x')).toBe(false);
    });
});
