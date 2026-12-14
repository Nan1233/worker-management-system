const bcrypt = require("bcrypt");
const { publicRoleFields } = require("../utils/roles");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const userModel = require("../models/userModel");
const refreshSessionService = require("../services/refreshSessionService");
const auditService = require("../services/auditService");
const { setCachedAuthUser } = require("../utils/authUserCache");

const ACCESS_TOKEN_EXPIRES_IN =
    process.env.ACCESS_TOKEN_EXPIRES_IN || "1h";

const REFRESH_TOKEN_TTL_DAYS = Math.max(1, Number(process.env.REFRESH_TOKEN_TTL_DAYS || 90));

const REFRESH_COOKIE_NAME = "ktc_refresh_token";

function parseCookie(req, name) {
    const cookieHeader = String(req.headers.cookie || "");
    for (const part of cookieHeader.split(";")) {
        const separator = part.indexOf("=");
        if (separator < 0) continue;
        const key = part.slice(0, separator).trim();
        if (key !== name) continue;
        try {
            return decodeURIComponent(part.slice(separator + 1).trim());
        } catch {
            return part.slice(separator + 1).trim();
        }
    }
    return "";
}

function getRequestRefreshToken(req) {
    const bodyToken = typeof req.body?.refreshToken === "string"
        ? req.body.refreshToken.trim()
        : "";
    return bodyToken || parseCookie(req, REFRESH_COOKIE_NAME);
}

// The SPA and API live on different sites in deployment (Render / workers.dev), so the refresh
// cookie must be Secure + SameSite=None there. On a Cloudflare Worker NODE_ENV is not guaranteed
// to be populated, so the Worker runtime is treated as a cross-site HTTPS deployment too.
function isCrossSiteCookieRuntime() {
    return process.env.NODE_ENV === "production"
        || process.env.KTC_CLOUDFLARE_WORKER === "true"
        || Boolean(globalThis.__KTC_CLOUDFLARE_WORKER);
}

function refreshCookieBaseOptions() {
    const crossSite = isCrossSiteCookieRuntime();
    return {
        httpOnly: true,
        secure: crossSite,
        sameSite: crossSite ? "none" : "lax",
        path: "/api/auth",
    };
}

function setRefreshCookie(res, refreshToken, expiresAt = null) {
    const absoluteExpiry = expiresAt ? new Date(expiresAt).getTime() : NaN;
    const remainingMs = Number.isFinite(absoluteExpiry)
        ? Math.max(0, absoluteExpiry - Date.now())
        : REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, { ...refreshCookieBaseOptions(), maxAge: remainingMs });
}

function clearRefreshCookie(res) {
    res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieBaseOptions());
}

function shouldReturnRefreshToken(req) {
    // Compatibility discriminator only, NOT client authentication: arbitrary HTTP
    // clients can spoof both User-Agent and Origin. Never use this predicate to
    // bypass account/role/password checks. Electron retains a body-token fallback
    // because file:// cookie behavior varies; HTTP(S) browser origins stay cookie-only.
    const userAgent = String(req.headers["user-agent"] || "");
    const origin = String(req.headers.origin || "").trim().toLowerCase();
    const isOpaqueNativeOrigin = !origin || origin === "null" || origin.startsWith("file:");
    return /electron/i.test(userAgent) && isOpaqueNativeOrigin;
}

function getRefreshTokenExpiresAt() {
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
    return expiresAt.toISOString().slice(0, 19).replace("T", " ");
}

function safeAuthDiagnosticText(value) {
    return String(value || "")
        .replace(/mysql:\/\/[^@\s/]+@/gi, "mysql://[REDACTED]@")
        .replace(/https?:\/\/[^/\s:@]+:[^@\s/]+@/gi, "https://[REDACTED]@")
        .replace(/\bBearer\s+\S+/gi, "Bearer [REDACTED]")
        .replace(/\b[a-f0-9]{64}\b/gi, "[REDACTED_TOKEN]")
        .replace(/[\r\n\t]+/g, " ")
        .slice(0, 500);
}

function safeAuthErrorDiagnostics(error, stage) {
    const stack = typeof error?.stack === "string"
        ? error.stack.split("\n").slice(0, 8).map(safeAuthDiagnosticText)
        : [];
    return {
        stage,
        name: safeAuthDiagnosticText(error?.name || "Error"),
        code: safeAuthDiagnosticText(error?.code || "AUTH_LOGIN_FAILED"),
        message: safeAuthDiagnosticText(error?.message || "Unknown error"),
        stack
    };
}

function findExactUserByUsername(username) {
    return new Promise((resolve, reject) => {
        userModel.findExactByUsername(username, (error, results) => {
            if (error) return reject(error);
            resolve(results || []);
        });
    });
}

function findUsersByWorkerCode(workerCode) {
    return new Promise((resolve, reject) => {
        userModel.findAllByWorkerCode(workerCode, (error, results) => {
            if (error) return reject(error);
            resolve(results || []);
        });
    });
}

async function resolveLoginAccount(loginName, accessType = null) {
    // Worker login uses an employee code, so resolve the linked workers profile
    // before checking an exact username. This prevents an orphan users row whose
    // username equals a worker code from shadowing the real worker account.
    if (accessType === "worker") {
        const workerUsers = await findUsersByWorkerCode(loginName);
        if (workerUsers.length === 1) {
            return { user: workerUsers[0], ambiguous: false, matchedBy: "worker_code" };
        }
        if (workerUsers.length > 1) {
            return {
                user: null,
                ambiguous: true,
                matchedBy: "worker_code",
                usernames: workerUsers.map((item) => item.username)
            };
        }
    }

    // Management / legacy login retains exact-username priority.
    const exactUsers = await findExactUserByUsername(loginName);
    if (exactUsers.length > 0) {
        return { user: exactUsers[0], ambiguous: false, matchedBy: "username" };
    }

    // Legacy fallback: resolve by employee code when no exact username exists.
    const workerUsers = await findUsersByWorkerCode(loginName);
    if (workerUsers.length === 1) {
        return { user: workerUsers[0], ambiguous: false, matchedBy: "worker_code" };
    }
    if (workerUsers.length > 1) {
        return {
            user: null,
            ambiguous: true,
            matchedBy: "worker_code",
            usernames: workerUsers.map((item) => item.username)
        };
    }
    return { user: null, ambiguous: false, matchedBy: null };
}

function getClientIp(req) {
    // Express req.ip already applies the deployment-aware trust-proxy policy.
    // Never trust raw X-Forwarded-For directly here.
    return req.ip || req.socket?.remoteAddress || null;
}

function getDeviceName(req) {
    const requestedDeviceName = req.body?.device_name;

    if (
        typeof requestedDeviceName === "string" &&
        requestedDeviceName.trim()
    ) {
        return requestedDeviceName.trim().slice(0, 100);
    }

    const userAgent = req.headers["user-agent"];

    if (
        typeof userAgent === "string" &&
        userAgent.trim()
    ) {
        return userAgent.trim().slice(0, 100);
    }

    return "Unknown device";
}

function generateAccessToken(user, familyId) {
    return jwt.sign(
        {
            id: user.id || user.user_id,
            worker_id: user.worker_id || null,
            worker_code: user.worker_code || null,
            username: user.username,
            sid: familyId,
            // super_admin is presented as admin + is_super_admin; authorization re-reads the DB row anyway.
            ...publicRoleFields(user.role)
        },
        process.env.JWT_SECRET,
        {
            algorithm: 'HS256',
            ...(['test','main','production'].includes(String(process.env.KTC_ENVIRONMENT || '').trim().toLowerCase()) ? { audience: `ktc-wms:${String(process.env.KTC_ENVIRONMENT).trim().toLowerCase()}` } : {}),
            expiresIn: ACCESS_TOKEN_EXPIRES_IN
        }
    );
}

async function issueLoginSession(req, res, user, onStage = () => {}) {
    onStage("read_previous_session_credential");
    const bodyPreviousRefreshToken = shouldReturnRefreshToken(req) &&
        typeof req.body?.previous_refresh_token === "string"
        ? req.body.previous_refresh_token.trim()
        : "";
    const previousRefreshToken =
        bodyPreviousRefreshToken || parseCookie(req, REFRESH_COOKIE_NAME);

    // Khi đổi tài khoản, thu hồi phiên cũ trước khi tạo phiên mới. Điều này
    // ngăn tab/PWA cũ dùng refresh token trước đó để ghi đè tài khoản vừa đăng nhập.
    if (previousRefreshToken) {
        onStage("revoke_previous_session");
        try {
            // A missing/expired token is an allowed no-op (service returns found:false).
            // Infrastructure failures must stop login before creating a new family.
            await refreshSessionService.revokeFamilyByRefreshToken(previousRefreshToken);
        } catch {
            console.error("AUTH_PREVIOUS_SESSION_REVOCATION_FAILED");
            return res.status(503).json({
                success: false,
                code: "AUTH_PREVIOUS_SESSION_REVOCATION_FAILED",
                message: "Không thể hoàn tất đăng nhập an toàn. Vui lòng thử lại."
            });
        }
    }

    onStage("create_session_family");
    const expiresAt = getRefreshTokenExpiresAt();
    const userAgent =
        typeof req.headers["user-agent"] === "string"
            ? req.headers["user-agent"]
            : null;

    // Persist family root before exposing any usable refresh credential.
    const rootSession = await refreshSessionService.createExclusiveFamilyRoot({
        user_id: user.id,
        device_id: crypto.randomUUID(),
        device_name: getDeviceName(req),
        user_agent: userAgent,
        ip_address: getClientIp(req),
        expires_at: expiresAt
    });
    const refreshToken = rootSession.refreshToken;
    onStage("sign_access_token");
    const accessToken = generateAccessToken(user, rootSession.familyId);

    // Làm nóng cache xác thực để các API ngay sau đăng nhập không phải
    // truy vấn lại users/workers qua TiDB cho từng request.
    setCachedAuthUser({
        id: user.id,
        username: user.username,
        role: user.role,
        status: user.status || "active",
        worker_id: user.worker_id || null,
        worker_code: user.worker_code || null,
        worker_status: user.worker_status || (user.role === "worker" ? "active" : null)
    });

    onStage("set_refresh_cookie");
    setRefreshCookie(res, refreshToken, rootSession.expiresAt);

    const responseBody = {
        success: true,
        message: "Đăng nhập thành công",
        token: accessToken,
        accessToken,
        ...(shouldReturnRefreshToken(req) ? { refreshToken } : {}),
        expiresIn: ACCESS_TOKEN_EXPIRES_IN,
        user: {
            id: user.id,
            worker_id: user.worker_id || null,
            worker_code: user.worker_code || null,
            username: user.username,
            full_name: user.full_name,
            ...publicRoleFields(user.role)
        }
    };

    res.status(200).json(responseBody);

    // Nhật ký không được làm chậm phản hồi đăng nhập. Việc ghi log chạy nền
    // sau khi token và thông tin người dùng đã được trả về client.
    void auditService.logActivity({
        userId: user.id,
        action: "LOGIN",
        entityType: "user_session",
        entityId: null,
        description: "Đăng nhập thành công",
        metadata: {
            role: user.role,
            login_mode:
                user.role === "worker"
                    ? "employee_code"
                    : "employee_code_password",
            device_name: getDeviceName(req)
        },
        req
    }).catch((auditError) => {
        console.error("Không thể ghi nhật ký đăng nhập:", auditError);
    });

    return;


}

exports.login = async (req, res) => {
    let stage = "read_login_input";
    try {
        const username =
            typeof req.body?.username === "string"
                ? req.body.username.trim()
                : "";

        const password =
            typeof req.body?.password === "string"
                ? req.body.password
                : "";

        const accessType =
            req.body?.access_type === "worker" ||
            req.body?.access_type === "management"
                ? req.body.access_type
                : null;

        if (!username) {
            return res.status(400).json({
                success: false,
                message: "Vui lòng nhập mã nhân viên"
            });
        }

        if (!process.env.JWT_SECRET) {
            console.error("Thiếu biến môi trường JWT_SECRET");

            return res.status(500).json({
                success: false,
                message: "Cấu hình xác thực chưa hợp lệ"
            });
        }

        stage = "resolve_login_account";
        const resolvedAccount = await resolveLoginAccount(username, accessType);

        if (resolvedAccount.ambiguous) {
            // Keep detailed diagnostics server-side only. Public failures must
            // not confirm whether an employee code belongs to any account.
            console.error("AUTH_ACCOUNT_AMBIGUOUS", {
                candidateCount: resolvedAccount.usernames.length
            });
        }
        if (resolvedAccount.ambiguous || !resolvedAccount.user) {
            return res.status(401).json({
                success: false,
                code: "INVALID_CREDENTIALS",
                message: "Thông tin đăng nhập không hợp lệ"
            });
        }

        const user = resolvedAccount.user;
        const userIsInactive = user.status !== "active";
        const workerIsInactive =
            user.role === "worker" &&
            user.worker_status !== "active";

        if (userIsInactive || workerIsInactive) {
            // Avoid revealing account status during unauthenticated login.
            return res.status(401).json({
                success: false,
                code: "INVALID_CREDENTIALS",
                message: "Thông tin đăng nhập không hợp lệ"
            });
        }

        /*
         * Luồng mới:
         * - Công nhân: chỉ cần mã nhân viên.
         * - Quản lý/tổ trưởng/admin: bắt buộc thêm mật khẩu.
         *
         * Nếu client cũ chưa gửi access_type, vẫn giữ cách đăng nhập
         * bằng username + password để không làm hỏng desktop cũ.
         */
        if (accessType === "worker") {
            if (user.role !== "worker") {
                return res.status(401).json({
                    success: false,
                    code: "INVALID_CREDENTIALS",
                    message: "Thông tin đăng nhập không hợp lệ"
                });
            }

            return await issueLoginSession(req, res, user, (nextStage) => { stage = nextStage; });
        }

        if (accessType === "management") {
            if (
                !["super_admin", "admin", "admin_ops", "manager", "lead"].includes(
                    user.role
                )
            ) {
                return res.status(401).json({
                    success: false,
                    code: "INVALID_CREDENTIALS",
                    message: "Thông tin đăng nhập không hợp lệ"
                });
            }

            if (!password) {
                return res.status(400).json({
                    success: false,
                    message: "Vui lòng nhập mật khẩu quản lý"
                });
            }
        } else if (!password) {
            return res.status(400).json({
                success: false,
                message: "Thiếu mật khẩu"
            });
        }

        stage = "verify_management_password";
        const passwordIsValid = await bcrypt.compare(
            password,
            user.password
        );

        if (!passwordIsValid) {
            return res.status(401).json({
                success: false,
                code: "INVALID_CREDENTIALS",
                message: "Thông tin đăng nhập không hợp lệ"
            });
        }

        return await issueLoginSession(req, res, user, (nextStage) => { stage = nextStage; });
    } catch (error) {
        console.error("AUTH_LOGIN_ERROR", safeAuthErrorDiagnostics(error, stage));

        const databaseUnavailable = [
            "ECONNREFUSED",
            "ETIMEDOUT",
            "PROTOCOL_CONNECTION_LOST",
            "ER_ACCESS_DENIED_ERROR"
        ].includes(error?.code);

        return res.status(databaseUnavailable ? 503 : 500).json({
            success: false,
            code: databaseUnavailable ? "AUTH_DATABASE_UNAVAILABLE" : "AUTH_LOGIN_FAILED",
            message: databaseUnavailable
                ? "Hệ thống dữ liệu đang khởi động lại. Vui lòng thử lại sau ít phút"
                : "Không thể đăng nhập lúc này"
        });
    }
};

exports.refresh = async (req, res) => {
    try {
        const refreshToken = getRequestRefreshToken(req);
        if (!refreshToken) {
            clearRefreshCookie(res);
            return res.status(400).json({ success: false, code: "REFRESH_TOKEN_INVALID", message: "Thiếu refresh token" });
        }
        if (!process.env.JWT_SECRET) {
            return res.status(500).json({ success: false, message: "Cấu hình xác thực chưa hợp lệ" });
        }

        const rotated = await refreshSessionService.rotateRefreshToken({
            refreshToken,
            userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null,
            ipAddress: getClientIp(req),
        });
        const session = rotated.user;
        const accessToken = generateAccessToken(session, rotated.familyId);

        setCachedAuthUser({
            id: session.user_id,
            username: session.username,
            role: session.role,
            status: session.status,
            worker_id: session.worker_id || null,
            worker_code: session.worker_code || null,
            worker_status: session.worker_status || null
        });

        setRefreshCookie(res, rotated.refreshToken, rotated.expiresAt);
        return res.status(200).json({
            success: true,
            message: "Làm mới phiên đăng nhập thành công",
            token: accessToken,
            accessToken,
            ...(shouldReturnRefreshToken(req) ? { refreshToken: rotated.refreshToken } : {}),
            expiresIn: ACCESS_TOKEN_EXPIRES_IN,
            user: {
                id: session.user_id,
                worker_id: session.worker_id || null,
                worker_code: session.worker_code || null,
                username: session.username,
                full_name: session.full_name,
                ...publicRoleFields(session.role)
            }
        });
    } catch (error) {
        const code = error?.code || "REFRESH_TOKEN_INVALID";
        const securityCodes = new Set([
            "REFRESH_TOKEN_INVALID", "REFRESH_TOKEN_EXPIRED", "REFRESH_TOKEN_REVOKED",
            "REFRESH_TOKEN_REUSE_DETECTED", "SESSION_USER_DISABLED", "REFRESH_TOKEN_RELOGIN_REQUIRED"
        ]);
        if (securityCodes.has(code)) {
            clearRefreshCookie(res);
            const status = code === "SESSION_USER_DISABLED" ? 403 : 401;
            return res.status(status).json({
                success: false,
                code,
                message: code === "SESSION_USER_DISABLED"
                    ? "Tài khoản đã bị khóa. Vui lòng đăng nhập lại"
                    : "Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại"
            });
        }
        console.error("AUTH_REFRESH_ERROR", {
            code: error?.code || "REFRESH_TOKEN_ERROR",
            name: error?.name || "Error"
        });
        return res.status(500).json({ success: false, message: "Không thể làm mới phiên đăng nhập lúc này" });
    }
};

exports.logout = async (req, res) => {
    try {
        const refreshToken = getRequestRefreshToken(req);

        if (!refreshToken) {
            // Nothing to revoke server-side; still retire any stale cookie so the browser
            // does not keep a dead credential, and let the client finish its local logout.
            clearRefreshCookie(res);
            return res.status(200).json({
                success: true,
                message: "Đăng xuất thành công"
            });
        }

        await refreshSessionService.revokeFamilyByRefreshToken(refreshToken);
        clearRefreshCookie(res);

        try {
            await auditService.logActivity({
                userId: req.user?.id || null,
                action: "LOGOUT",
                entityType: "user_session",
                entityId: null,
                description: "Đăng xuất",
                metadata: null,
                req
            });
        } catch (auditError) {
            console.error(
                "Không thể ghi nhật ký đăng xuất:",
                { code: auditError?.code || "AUDIT_FAILED", name: auditError?.name || "Error" }
            );
        }

        return res.status(200).json({
            success: true,
            message: "Đăng xuất thành công"
        });
    } catch (error) {
        console.error("AUTH_LOGOUT_ERROR", {
            code: typeof error?.code === "string" ? error.code : "AUTH_LOGOUT_FAILED",
            name: typeof error?.name === "string" ? error.name : "Error"
        });

        return res.status(500).json({
            success: false,
            message: "Không thể đăng xuất lúc này"
        });
    }
};

const MIN_NEW_PASSWORD_LENGTH = 8;

/**
 * PUT /api/auth/password - a signed-in admin/manager/lead changes their own password.
 * Workers sign in with their employee code only and have no password to change.
 * Other refresh sessions are revoked, so every device must sign in again.
 */
exports.changePassword = async (req, res) => {
    const fail = (status, code, message) => res.status(status).json({ success: false, code, message });
    try {
        const userId = Number(req.user?.id);
        if (!Number.isInteger(userId) || userId <= 0) return fail(401, "AUTH_REQUIRED", "Chưa xác thực");
        if (String(req.user?.role || "").toLowerCase() === "worker") {
            return fail(403, "PASSWORD_NOT_APPLICABLE", "Công nhân đăng nhập bằng mã nhân viên, không có mật khẩu để đổi");
        }

        const text = (value) => (typeof value === "string" ? value : "");
        const currentPassword = text(req.body?.current_password);
        const newPassword = text(req.body?.new_password);
        const confirmPassword = text(req.body?.confirm_password);

        if (!currentPassword || !newPassword || !confirmPassword) return fail(422, "PASSWORD_FIELDS_REQUIRED", "Vui lòng nhập mật khẩu hiện tại, mật khẩu mới và xác nhận mật khẩu mới");
        if (newPassword !== confirmPassword) return fail(422, "PASSWORD_CONFIRM_MISMATCH", "Mật khẩu mới và phần xác nhận không khớp");
        if (newPassword.length < MIN_NEW_PASSWORD_LENGTH) return fail(422, "PASSWORD_TOO_SHORT", `Mật khẩu mới tối thiểu ${MIN_NEW_PASSWORD_LENGTH} ký tự`);
        if (Buffer.byteLength(newPassword, "utf8") > 72) return fail(422, "PASSWORD_TOO_LONG", "Mật khẩu mới không được vượt quá 72 byte UTF-8");
        if (newPassword === currentPassword) return fail(422, "PASSWORD_UNCHANGED", "Mật khẩu mới phải khác mật khẩu hiện tại");

        const db = require("../config/db");
        const [rows] = await db.promise().query("SELECT id, password, status FROM users WHERE id = ? LIMIT 1", [userId]);
        const user = rows[0];
        if (!user || user.status !== "active") return fail(403, "USER_INACTIVE", "Tài khoản đã bị khóa. Vui lòng liên hệ quản lý");

        // 400, not 401: a 401 makes the web app think the session expired and sign the user out.
        if (!(await bcrypt.compare(currentPassword, user.password))) return fail(400, "CURRENT_PASSWORD_INVALID", "Mật khẩu hiện tại không đúng");

        const passwordHash = await bcrypt.hash(newPassword, 10);
        await db.promise().query("UPDATE users SET password = ? WHERE id = ?", [passwordHash, userId]);
        await refreshSessionService.revokeAllUserFamilies(userId);
        clearRefreshCookie(res);

        void auditService.logActivity({
            userId,
            action: "PASSWORD_CHANGED",
            entityType: "user",
            entityId: userId,
            description: "Người dùng tự đổi mật khẩu",
            metadata: { sessions_revoked: true },
            req
        }).catch((auditError) => console.error("Không thể ghi nhật ký đổi mật khẩu:", auditError));

        return res.status(200).json({ success: true, code: "PASSWORD_CHANGED", message: "Đổi mật khẩu thành công. Vui lòng đăng nhập lại." });
    } catch (error) {
        console.error("AUTH_PASSWORD_CHANGE_ERROR", { code: error?.code || "PASSWORD_CHANGE_FAILED", name: error?.name || "Error" });
        return fail(500, "PASSWORD_CHANGE_FAILED", "Không thể đổi mật khẩu lúc này");
    }
};
