const { query } = require("./productionTempModelShared");

function lockReport(connection, id) {
    return query(connection, "SELECT * FROM production_reports_temp WHERE id=? FOR UPDATE", [id]);
}

function findManagerScope(connection, userId, processId) {
    return query(connection, "SELECT 1 FROM manager_processes WHERE manager_id=? AND process_id=? LIMIT 1", [userId, processId]);
}

function markDeleted(connection, note, userId, id, status, updatedAt) {
    return query(connection, "UPDATE production_reports_temp SET status='deleted',review_note=?,reviewed_by=?,updated_at=NOW() WHERE id=? AND status=? AND updated_at=?", [note, userId, id, status, updatedAt]);
}

module.exports = { lockReport, findManagerScope, markDeleted };
