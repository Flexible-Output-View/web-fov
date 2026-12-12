export const CHAT_MESSAGE_LIMIT = { windowMs: 10 * 1000, limit: 10 };

export function createThrottle({ limit, windowMs, now = () => Date.now() }) {
    const hits = new Map();

    return function allow(key) {
        const current = now();
        const recent = (hits.get(key) || []).filter((time) => current - time < windowMs);
        if (recent.length >= limit) {
            hits.set(key, recent);
            return false;
        }
        recent.push(current);
        hits.set(key, recent);
        return true;
    };
}
