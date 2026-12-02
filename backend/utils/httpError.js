const isProduction = () => process.env.NODE_ENV === "production";

const publicMessage = (error, fallback = "Đã xảy ra lỗi hệ thống") => {
    if (error?.isPublic && error?.message) return error.message;

    // Expected client/business errors (4xx) should explain what the user must
    // correct, even in production. Never expose raw database/driver failures.
    const status = Number(error?.status || 0);
    const hasDatabaseDetails = Boolean(
        error?.sqlState ||
        error?.sqlMessage ||
        error?.errno ||
        /^ER_[A-Z0-9_]+$/.test(String(error?.code || ""))
    );
    if (status >= 400 && status < 500 && !hasDatabaseDetails && error?.message) {
        return error.message;
    }

    return isProduction() ? fallback : (error?.message || fallback);
};

const publicError = (message, status = 400) => {
    const error = new Error(message);
    error.status = status;
    error.isPublic = true;
    return error;
};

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

// Preserve the existing strict 500 response policy for database handlers.
const safeDbError = (res, error, fallback) => {
    console.error(fallback, databaseErrorLogFields(error));
    return res.status(500).json({ success: false, message: isProduction() ? fallback : (error?.message || fallback) });
};

module.exports = { publicMessage, publicError, isProduction, safeDbError, databaseErrorLogFields };
