function databaseErrorLogFields(error) {
    const cause = error?.cause;
    const code = error?.code ?? cause?.code;
    const errno = error?.errno ?? cause?.errno;
    const sqlState = error?.sqlState ?? cause?.sqlState;
    const status = Number(error?.status ?? error?.statusCode ?? cause?.status ?? cause?.statusCode);
    return {
        code: typeof code === "string" && /^(?:ER_|ECONN|ETIMEDOUT|EAI_|ENET|UND_ERR_|PROTOCOL_)[A-Z0-9_]*$/.test(code) && code.length <= 64 ? code : null,
        errno: Number.isInteger(errno) ? errno : null,
        sqlState: typeof sqlState === "string" && /^[A-Z0-9]{5}$/.test(sqlState) ? sqlState : null,
        status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
    };
}

// mysql2 pool errors can be plain Error objects without a driver code.
const transientCodes = new Set([
    "ER_ACCESS_DENIED_ERROR", "ER_CON_COUNT_ERROR", "ER_TOO_MANY_USER_CONNECTIONS",
    "ER_SERVER_SHUTDOWN", "ER_CONNECTION_KILLED", "ECONNREFUSED", "ETIMEDOUT",
    "PROTOCOL_CONNECTION_LOST", "PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR",
    "ECONNRESET", "EPIPE", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH",
    "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_SOCKET",
]);
function isDatabaseUnavailable(error) {
    const seen = new Set();
    for (let current = error; current && !seen.has(current); current = current.cause) {
        seen.add(current);
        if (transientCodes.has(current.code)) return true;
        if (["Queue limit reached.", "No connections available.", "Pool is closed."].includes(current.message)) return true;
        if (typeof current.sqlState === "string" && /^08[A-Z0-9]{3}$/.test(current.sqlState)) return true;
        if ([429, 502, 503, 504].includes(Number(current.status ?? current.statusCode))) return true;
    }
    return false;
}

function respondAuthenticationFailure(res, error) {
    const unavailable = isDatabaseUnavailable(error);
    console.error("AUTH_INTERNAL_ERROR", databaseErrorLogFields(error));
    return res.status(unavailable ? 503 : 500).json({
        code: unavailable ? "AUTH_DATABASE_UNAVAILABLE" : "AUTH_INTERNAL_ERROR",
        message: unavailable ? "Không thể xác thực tài khoản lúc này" : "Lỗi xác thực nội bộ",
    });
}

function respondJwtFailure(res, error) {
    if (error?.name === "TokenExpiredError") return res.status(401).json({code:"TOKEN_EXPIRED",message:"Phiên đăng nhập đã hết hạn"});
    if (error?.name === "JsonWebTokenError" || error?.name === "NotBeforeError") return res.status(401).json({code:"TOKEN_INVALID",message:"Token không hợp lệ"});
    return respondAuthenticationFailure(res, error);
}

module.exports = { databaseErrorLogFields, isDatabaseUnavailable, respondAuthenticationFailure, respondJwtFailure };
