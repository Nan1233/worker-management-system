const { normalizeIds } = require("../domain/productionTempIdNormalization");
const db = require("../config/db");

// TiDB Cloud Serverless does not allow concurrent statements on the same
// transaction connection. Keep transaction-bound statements strictly
// sequential even when application code uses Promise.all().
const transactionQueues = new WeakMap();

const enqueueTransactionQuery = (executor, task) => {
    const previous = transactionQueues.get(executor) || Promise.resolve();
    const current = previous.then(task, task);
    transactionQueues.set(executor, current.catch(() => {}));
    return current;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isRetryableLockTimeout = (error) =>
    Number(error?.errno) === 1205
    || Number(error?.errno) === 1213
    || String(error?.code || "") === "ER_LOCK_DEADLOCK"
    || String(error?.message || "").includes("Lock wait timeout exceeded")
    || String(error?.message || "").includes("Deadlock found when trying to get lock");

const executeRaw = (executor, sql, params = []) => {
    // mysql2 callback connections expose `.promise()`; promise connections
    // returned by `pool.promise().getConnection()` do not. Approved-report
    // transactions use the latter, so never pass a callback to their query().
    if (typeof executor?.promise !== "function" && Number(executor?.query?.length || 0) < 3) {
        return Promise.resolve(executor.query(sql, params)).then((result) =>
            Array.isArray(result) && result.length === 2 ? result[0] : result
        );
    }
    return new Promise((resolve, reject) => {
        executor.query(sql, params, (error, result) => {
            if (error) return reject(error);
            resolve(result);
        });
    });
};

const isTempReportApprovalSelect = (sql) => {
    const text = String(sql || "");
    return /FROM\s+production_reports_temp\s+temp/i.test(text)
        && /\bFOR\s+UPDATE\b/i.test(text);
};

const removeApprovalRowLock = (sql) =>
    String(sql || "").replace(/\s+FOR\s+UPDATE\b/gi, "");

const queryWithLockRetry = async (executor, sql, params = []) => {
    // Approval selection is optimistic (status + updated_at are checked
    // before writes). Do not hold a pessimistic temp-row lock across standard
    // resolution, snapshot creation and audit writes on TiDB Cloud Serverless.
    const effectiveSql = isTempReportApprovalSelect(sql)
        ? removeApprovalRowLock(sql)
        : sql;

    // TiDB 1205 may happen while another approval transaction is committing.
    // Retry only transient lock/deadlock errors. Backoff is capped so this
    // cannot turn a database contention issue into an unbounded Worker wait.
    const maxAttempts = 7;
    let lastError;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
            return await executeRaw(executor, effectiveSql, params);
        } catch (error) {
            lastError = error;
            // A deadlock can roll back the entire server-side transaction.
            // Replaying one statement would then execute outside the original
            // atomic unit (or against an invalid transaction). Let its owner
            // roll back and recover at the whole-request boundary instead.
            if (executor?.__ktcTransactionActive || !isRetryableLockTimeout(error) || attempt >= maxAttempts - 1) throw error;
            // 250, 500, 1000, 1500, 2000, 2500 ms. Keep the final retry bounded.
            await sleep(Math.min(250 * (attempt + 1), 2500));
        }
    }
    throw lastError;
};

// Keep the Cloudflare subrequest-saving rules in one place. These tables never
// consume the generated id, so SELECT LAST_INSERT_ID() would be redundant.
// The explicit duplicate-lock check is retained to preserve the existing rule.
const shouldRecoverInsertId = (sql, result) => {
    const statement = String(sql || "");
    const isInsert = /^\s*INSERT\s+/i.test(statement);
    const currentInsertId = Number(result?.insertId || 0);
    const hasNoAutoIncrementId = /^\s*INSERT\s+INTO\s+`?production_report_duplicate_locks\b/i.test(statement);
    const idNeverReadTable = /KTC_BATCH_ID_LOOKUP/i.test(statement)
        || /^\s*INSERT\s+INTO\s+`?(?:production_report_duplicate_locks|production_temp_machine_lines|production_temp_machine_defects|production_temp_defects|production_temp_deductions|report_edit_logs|report_action_logs|activity_logs|report_versions)\b/i.test(statement);
    return isInsert && currentInsertId <= 0 && !hasNoAutoIncrementId && !idNeverReadTable;
};

/**
 * Execute a SQL statement and normalize MySQL/TiDB INSERT metadata.
 *
 * Cloudflare Worker deployments can expose a ResultSetHeader without a
 * usable insertId even though TiDB successfully inserted the auto-increment
 * row. The production-report transaction depends on that id immediately
 * afterwards, so recover LAST_INSERT_ID() on the same connection when the
 * driver did not populate result.insertId.
 */
const executeQuery = async (executor, sql, params = []) => {
    const result = await queryWithLockRetry(executor, sql, params);

    if (!shouldRecoverInsertId(sql, result)) return result;

    const idRows = await queryWithLockRetry(executor, "SELECT LAST_INSERT_ID() AS insertId", []);
    const insertId = Number(idRows?.[0]?.insertId || 0);
    return {
        ...(result || {}),
        insertId,
    };
};

const query = (executor, sql, params = []) => {
    if (executor?.__ktcTransactionActive) {
        return enqueueTransactionQuery(executor, () => executeQuery(executor, sql, params));
    }
    return executeQuery(executor, sql, params);
};

/**
 * Keep the production submission connection setup limited to features that
 * are supported by the TiDB Cloud Serverless runtime used by Cloudflare.
 *
 * Do not issue TiDB-specific optional SET SESSION variables here. The
 * connected TiDB version may reject them with Error 1193 and turn an
 * otherwise valid production submission into HTTP 500.
 */
const prepareProductionSubmissionConnection = async (connection) => connection;

const getConnection = () =>
    new Promise((resolve, reject) => {
        db.getConnection(async (error, connection) => {
            if (error) return reject(error);
            try {
                await prepareProductionSubmissionConnection(connection);
                resolve(connection);
            } catch (prepareError) {
                console.warn("[KTC][DB] optional connection setup unavailable", {
                    message: prepareError?.message,
                    code: prepareError?.code,
                });
                resolve(connection);
            }
        });
    });

const beginTransaction = (connection) =>
    new Promise((resolve, reject) => {
        connection.beginTransaction((error) => {
            if (error) return reject(error);
            connection.__ktcTransactionActive = true;
            resolve();
        });
    });

// Daily-hours (12 h) enforcement takes a row lock on `workers` and then SUMs the worker's reports.
// Under REPEATABLE READ the transaction's snapshot is fixed by its FIRST plain read (the idempotency
// lookup), i.e. BEFORE the lock wait ends - so after waiting for a concurrent submission to commit,
// the SUM still could not see that submission and every parallel request passed (4 x 4 h = 16 h
// accepted). READ COMMITTED makes each statement see the latest committed rows. The statement affects
// only the next transaction on this connection (no leakage into the pool); if a server rejects it we
// fall back to the default level rather than failing the request.
const beginReadCommittedTransaction = async (connection) => {
    // Cloudflare/TiDB HTTP driver: a separate SET TRANSACTION statement runs in its own stateless HTTP
    // session, so it never reaches the transaction that BEGIN opens later (and costs one extra subrequest).
    // The isolation level must travel with BEGIN itself.
    if (connection?.supportsBeginIsolation === true) {
        await new Promise((resolve, reject) => connection.beginTransaction({ isolation: "READ COMMITTED" }, (error) => (error ? reject(error) : resolve())));
        connection.__ktcTransactionActive = true;
        return;
    }
    try {
        await new Promise((resolve, reject) => connection.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED", (error) => (error ? reject(error) : resolve())));
    } catch (error) {
        console.warn(`[KTC] READ COMMITTED not applied for daily-hours transaction: ${error.code || error.message}`);
    }
    return beginTransaction(connection);
};

const flushTransactionQueries = async (connection) => {
    const pending = transactionQueues.get(connection);
    if (pending) await pending;
};

const commit = async (connection) => {
    // Never send COMMIT while a transaction-bound SQL statement is still queued.
    await flushTransactionQueries(connection);
    return new Promise((resolve, reject) => {
        connection.commit((error) => {
            if (error) {
                // A failed response does not establish whether COMMIT persisted.
                error.commitOutcomeUnknown = true;
                connection.__ktcCommitOutcomeUnknown = true;
                return reject(error);
            }
            connection.__ktcTransactionActive = false;
            transactionQueues.delete(connection);
            resolve();
        });
    });
};

// Resolves (never rejects) with { ok, error } for compatibility. Wait for queued SQL before
// ROLLBACK so a pending statement cannot execute after the transaction has been closed.
const rollback = async (connection) => {
    try {
        await flushTransactionQueries(connection);
    } catch (error) {
        // The original SQL error is already observed by its caller; rollback must still be attempted.
    }
    return new Promise((resolve) => connection.rollback((error) => {
        connection.__ktcTransactionActive = false;
        transactionQueues.delete(connection);
        const unknownCommit = connection.__ktcCommitOutcomeUnknown === true;
        if ((error || unknownCommit) && typeof connection.destroy === "function") {
            // mysql2 must never return a session with an unknown transaction
            // outcome to the pool. Destroy removes it from the pool; subsequent
            // caller release is harmless on the detached PoolConnection.
            try { connection.destroy(); } catch (destroyError) {
                console.error("[KTC][DB] failed to discard connection after rollback failure", destroyError?.code || destroyError?.message);
            }
        }
        if (unknownCommit) {
            const outcomeError = error || Object.assign(new Error("COMMIT outcome is unknown; rollback cannot establish the outcome"), { commitOutcomeUnknown: true });
            resolve({ ok: false, error: outcomeError });
        } else resolve(error ? { ok: false, error } : { ok: true });
    }));
};

const editableFields = [
    "work_date",
    "entry_date",
    "shift",
    "operation_mode",
    "operation_type",
    "machine_no",
    "product_name",
    "total_time",
    "actual_time",
    "deduction_time",
    "standard_output",
    "standard_version_id",
    "machine_standard_id",
    "actual_output",
    "tt_ok",
    "tt_ng",
    "note",
    "extra_data"
];

module.exports = {
    query,
    getConnection,
    beginTransaction,
    beginReadCommittedTransaction,
    commit,
    rollback,
    normalizeIds,
    editableFields,
};
