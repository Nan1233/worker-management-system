'use strict';

// Preserve the driver result and the original two/three-argument overload.
// Transaction retry and insert-ID recovery remain separate concerns.
function callbackQuery(executor, sql, params) {
    return new Promise((resolve, reject) => {
        const done = (error, result) => {
            if (error) return reject(error);
            resolve(result);
        };
        if (params === undefined) executor.query(sql, done);
        else executor.query(sql, params, done);
    });
}

module.exports = { callbackQuery };
