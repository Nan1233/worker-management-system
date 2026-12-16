const { accessVerifyOptions } = require('../config/authAudience.cjs');
const jwt = require("jsonwebtoken");
const { assertActiveAccessSession } = require("../services/refreshSessionService");
const { effectiveRole, isSuperAdminRole } = require("../utils/roles");
const db = require("../config/db");
const { getOrLoadAuthUser } = require("../utils/authUserCache");

function normalize(value) { return String(value ?? "").trim().toLowerCase(); }
const { respondAuthenticationFailure, respondJwtFailure } = require("../utils/databaseErrorLogFields");

async function loadCurrentUser(userId) {
  const id = Number(userId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const [rows] = await db.promise().query(
    `SELECT u.id,u.username,u.role,u.status,w.id AS worker_id,w.status AS worker_status,DATABASE() AS database_name
     FROM users u
     LEFT JOIN workers w ON w.user_id=u.id
     WHERE u.id=? LIMIT 1`,
    [id]
  );
  return rows[0] || null;
}

/**
 * Xác thực nhanh cho các API chỉ đọc.
 * Vẫn xác nhận user/worker hiện tại từ DB và cache kết quả ngắn hạn,
 * nên role/status trong JWT không được tin cậy độc lập.
 */
module.exports = async (req, res, next) => {
  const authorization = String(req.headers.authorization || "");
  const [scheme, token] = authorization.split(" ");

  if (scheme !== "Bearer" || !token) {
    return res.status(401).json({ code: "TOKEN_MISSING", message: "Không có token" });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'], ...(['test','main', 'production'].includes(String(process.env.KTC_ENVIRONMENT || '').trim().toLowerCase()) ? { audience: `ktc-wms:${String(process.env.KTC_ENVIRONMENT).trim().toLowerCase()}` } : {}) });
  } catch (error) {
      return respondJwtFailure(res, error);
  }
  try {
    const userId = Number(decoded?.id);

    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(401).json({ code: "TOKEN_USER_INVALID", message: "Thông tin tài khoản trong token không hợp lệ" });
    }

    if (!(await assertActiveAccessSession(userId, decoded.sid))) {
      return res.status(401).json({ code: "SESSION_REPLACED", message: "Tài khoản đã đăng nhập ở nơi khác. Phiên này đã kết thúc." });
    }

    const currentUser = await getOrLoadAuthUser(userId, () => loadCurrentUser(userId));
    if (!currentUser) {
      return res.status(401).json({ code: "TOKEN_USER_NOT_FOUND", message: "Phiên đăng nhập cần được làm mới" });
    }

    const role = effectiveRole(currentUser.role);
    const userStatus = normalize(currentUser.status);
    const workerStatus = normalize(currentUser.worker_status);
    if (userStatus !== "active" || (role === "worker" && (!currentUser.worker_id || workerStatus !== "active"))) {
      return res.status(403).json({
        code: userStatus !== "active" ? "USER_INACTIVE" : "WORKER_INACTIVE",
        message: "Tài khoản đã bị khóa. Vui lòng liên hệ quản lý"
      });
    }

    req.user = {
      ...decoded,
      id: Number(currentUser.id),
      username: currentUser.username,
      role,
      is_super_admin: isSuperAdminRole(currentUser.role),
      worker_id: currentUser.worker_id ? Number(currentUser.worker_id) : null,
    };

    // Do not classify downstream handler failures as authentication errors.
  } catch (error) {
      return respondAuthenticationFailure(res, error);
  }
  return next();
};
