const db = require("../config/db");
const { assertProcessesScope } = require("./processAuthorizationService");

async function assertReviewProcessesScope(user, ids, action) {
    const [scopeRows] = await db.promise().query(
        `SELECT DISTINCT process_id FROM production_reports_temp WHERE id IN (${ids.map(() => "?").join(",")})`,
        ids
    );
    await assertProcessesScope(user, scopeRows.map((row) => row.process_id), { action });
}

module.exports = { assertReviewProcessesScope };
