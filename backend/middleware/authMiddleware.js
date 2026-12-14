const profile = require('../utils/submitProfiler');
const jwt = require("jsonwebtoken");
const { assertActiveAccessSession } = require("../services/refreshSessionService");
const db = require("../config/db");
const { getOrLoadAuthUser } = require("../utils/authUserCache");
const { effectiveRole, isSuperAdminRole } = require("../utils/roles");

function normalize(value) { return String(value ?? "").trim().toLowerCase(); }
const { respondAuthenticationFailure, respondJwtFailure } = require("../utils/databaseErrorLogFields");

async function loadCurrentUser(decoded) {
    const decodedUserId = Number(decoded?.id);
    const decodedWorkerId = Number(decoded?.worker_id);
    const decodedUsername = String(decoded?.username || "").trim();
    if (Number.isInteger(decodedUserId) && decodedUserId > 0) {
        const [rows] = await db.promise().query(`SELECT u.id,u.username,u.role,u.status,w.id AS worker_id,w.status AS worker_status,DATABASE() AS database_name FROM users u LEFT JOIN workers w ON w.user_id=u.id WHERE u.id=? LIMIT 1`, [decodedUserId]);
        // A token bound to a user ID must never be rebound to a different account
        // via its username/worker_id when that ID has been deleted or disabled.
        return rows[0] || null;
    }
    const conditions = [], params = [];
    if (decodedUsername) { conditions.push("TRIM(u.username)=?"); params.push(decodedUsername); }
    if (Number.isInteger(decodedWorkerId) && decodedWorkerId > 0) { conditions.push("w.id=?"); params.push(decodedWorkerId); }
    if (!conditions.length) return null;
    const [rows] = await db.promise().query(`SELECT u.id,u.username,u.role,u.status,w.id AS worker_id,w.status AS worker_status,DATABASE() AS database_name FROM users u LEFT JOIN workers w ON w.user_id=u.id WHERE ${conditions.join(" OR ")} ORDER BY CASE WHEN TRIM(u.username)=? THEN 0 ELSE 1 END,u.id LIMIT 1`, [...params, decodedUsername]);
    return rows[0] || null;
}

module.exports = async (req,res,next) => {
    const [scheme,token] = String(req.headers.authorization || "").split(" ");
    if (scheme !== "Bearer" || !token) return res.status(401).json({code:"TOKEN_MISSING",message:"Không có token"});
    let decoded;
    try {
        decoded = profile.measure('jwt', () => jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'], ...(['test','main','production'].includes(String(process.env.KTC_ENVIRONMENT || '').trim().toLowerCase()) ? { audience: `ktc-wms:${String(process.env.KTC_ENVIRONMENT).trim().toLowerCase()}` } : {}) }));
    } catch (error) {
        return respondJwtFailure(res, error);
    }
    try {
        const decodedUserId = Number(decoded?.id), decodedWorkerId = Number(decoded?.worker_id), decodedUsername = String(decoded?.username || "").trim();
        if ((!Number.isInteger(decodedUserId)||decodedUserId<=0) && (!Number.isInteger(decodedWorkerId)||decodedWorkerId<=0) && !decodedUsername) return res.status(401).json({code:"TOKEN_USER_INVALID",message:"Thông tin tài khoản trong token không hợp lệ"});
        if (!(await profile.measure('session', () => assertActiveAccessSession(decodedUserId, decoded.sid)))) {
            return res.status(401).json({code:"SESSION_REPLACED",message:"Tài khoản đã đăng nhập ở nơi khác. Phiên này đã kết thúc."});
        }
        // Only canonical user IDs share the user-ID cache. Legacy worker IDs
        // and usernames are different identity namespaces (numeric collisions/NaN).
        const currentUser = await profile.measure('user', () => Number.isInteger(decodedUserId) && decodedUserId > 0
            ? getOrLoadAuthUser(decodedUserId, () => loadCurrentUser(decoded))
            : loadCurrentUser(decoded));
        if (!currentUser) return res.status(401).json({code:"TOKEN_USER_NOT_FOUND",message:"Phiên đăng nhập cần được làm mới"});
        const role = effectiveRole(currentUser.role), userStatus = normalize(currentUser.status), workerStatus = normalize(currentUser.worker_status);
        if (userStatus !== "active" || (role === "worker" && (!currentUser.worker_id || workerStatus !== "active"))) return res.status(403).json({code:userStatus!=="active"?"USER_INACTIVE":"WORKER_INACTIVE",message:"Tài khoản đã bị khóa. Vui lòng liên hệ quản lý"});
        // role/is_super_admin come from the DB row; a forged JWT or request body cannot raise them.
        req.user = {...decoded,id:Number(currentUser.id),username:currentUser.username,role,is_super_admin:isSuperAdminRole(currentUser.role),worker_id:currentUser.worker_id?Number(currentUser.worker_id):null};
        // Do not classify downstream handler failures as authentication errors.
    } catch (error) {
        return respondAuthenticationFailure(res, error);
    }
    return next();
};
