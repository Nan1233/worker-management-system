const TOKEN_REFRESH_LEEWAY_MS = 2 * 60 * 1000;

function decodeJwtExpiration(token: string): number | null {
    try {
        const payloadPart = token.split(".")[1];
        if (!payloadPart) return null;

        const normalized = payloadPart
            .replace(/-/g, "+")
            .replace(/_/g, "/");
        const padded = normalized.padEnd(
            Math.ceil(normalized.length / 4) * 4,
            "="
        );
        const payload = JSON.parse(atob(padded)) as {
            exp?: number;
        };

        return Number.isFinite(payload.exp)
            ? Number(payload.exp) * 1000
            : null;
    } catch {
        return null;
    }
}

export function isAccessTokenExpired(token: string): boolean {
    const expiresAt = decodeJwtExpiration(token);
    return Boolean(expiresAt && expiresAt <= Date.now());
}

export function shouldRefreshAccessToken(token: string): boolean {
    const expiresAt = decodeJwtExpiration(token);

    if (!expiresAt) {
        return false;
    }

    return expiresAt - Date.now() <= TOKEN_REFRESH_LEEWAY_MS;
}

