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

module.exports = { databaseErrorLogFields };
