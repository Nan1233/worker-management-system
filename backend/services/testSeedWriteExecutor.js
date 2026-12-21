'use strict';
const { assertTestSeedIdentity } = require('./testSeedGuard');
const { assertTestSeedFence } = require('./testSeedLease');

// Preserve the driver's native callback transaction API, including isolation
// options and transaction markers. Guard the same acquired connection.
function createTestSeedWriteExecutor(db, env = process.env, lease = null) {
  if (!lease) throw new Error('TEST_SEED_LEASE_REQUIRED');
  function assertSql(sql) {
    if (typeof sql !== 'string' || !/^\s*(?:SELECT\b|INSERT\b|UPDATE\b|DELETE\b|SET\s+TRANSACTION\s+ISOLATION\s+LEVEL\s+READ\s+COMMITTED\s*$)/i.test(sql)) {
      throw new Error('TEST_SEED_SQL_NOT_ALLOWED');
    }
    if (/;\s*\S/.test(sql)) throw new Error('TEST_SEED_MULTIPLE_STATEMENTS');
  }
  async function acquireConnection() {
    const connection = await new Promise((resolve,reject) =>
      db.getConnection((error,value) => error ? reject(error) : resolve(value)));
    try {
      await assertTestSeedIdentity({
        query: (sql,params=[]) => new Promise((resolve,reject) =>
          connection.query(sql,params,(error,rows,fields) =>
            error ? reject(error) : resolve([rows,fields])))
      },env);
      // Wrap each lease, never mutate a pooled physical connection.
      let poisoned = false, fenced = false, active = false, released = false, releaseTask, transition = Promise.resolve(), busy = 0;
      function serialize(work) {
        if (released) return Promise.reject(new Error('TEST_SEED_CONNECTION_RELEASED'));
        busy++;
        const task = transition.then(work).finally(()=>{ busy--; });
        transition = task.catch(()=>{});
        return task;
      }
      const rawQuery = (sql,params=[]) => new Promise((resolve,reject) =>
        connection.query(sql,params,(error,rows,fields)=>error?reject(error):resolve([rows,fields])));
      function native(method,args=[]) {
        return new Promise((resolve,reject)=>connection[method](...args,error=>error?reject(error):resolve()));
      }
      function finish(task,callback) {
        if (typeof callback==='function') { task.then(()=>callback(null),callback); return; }
        return task;
      }
      function checkWrite(sql) {
        if (released) throw new Error('TEST_SEED_CONNECTION_RELEASED');
        if (poisoned) throw new Error('TEST_SEED_CONNECTION_QUARANTINED');
        if (busy) throw new Error('TEST_SEED_TRANSACTION_BUSY');
        assertSql(sql);
        if (/^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql) && !fenced) throw new Error('TEST_SEED_UNFENCED_WRITE');
      }
      const guarded = {
        supportsBeginIsolation: connection.supportsBeginIsolation,
        query(sql,...args) { checkWrite(sql); return connection.query(sql,...args); },
        execute(sql,...args) { checkWrite(sql); return connection.execute(sql,...args); },
        beginTransaction(...args) {
          const callback = typeof args[args.length-1]==='function'?args.pop():null;
          const task = serialize(async()=>{
            if (active || poisoned) throw new Error('TEST_SEED_TRANSACTION_STATE');
            active=true;
            try { await native('beginTransaction',args); } catch(error) { active=false; throw error; }
            try { await assertTestSeedFence({query:rawQuery},lease,env); fenced=true; }
            catch(error) { try { await native('rollback'); active=false; } catch(rollbackError) { poisoned=true; throw new AggregateError([error,rollbackError],'TEST_SEED_ROLLBACK_FAILED'); } throw error; }
          });
          return finish(task,callback);
        },
        commit(callback) {
          return finish(serialize(async()=>{ if (!fenced) throw new Error('TEST_SEED_UNFENCED_COMMIT'); try { await native('commit'); active=false; } finally { fenced=false; } }),callback);
        },
        rollback(callback) {
          return finish(serialize(async()=>{try { if (active) await native('rollback'); active=false; } catch(error) { poisoned=true; throw error; } finally { fenced=false; }}),callback);
        },
        release() {
          if (releaseTask) return releaseTask;
          released=true;
          releaseTask=(async()=>{
            await transition;
            try { if (poisoned) throw new Error('TEST_SEED_ROLLBACK_OUTCOME_UNKNOWN'); if (active) await native('rollback'); }
            catch(error) {
              // Never return a connection with uncertain transaction state to the pool.
              if (typeof connection.destroy==='function') await connection.destroy();
              else throw new AggregateError([error], 'TEST_SEED_CONNECTION_QUARANTINED_NO_DESTROY');
              throw error;
            } finally { active=false; fenced=false; }
            await connection.release();
          })();
          return releaseTask;
        }
      };
      guarded.promise = () => ({
        query(sql,params=[]) {
          return new Promise((resolve,reject) => guarded.query(sql,params,(error,rows,fields) =>
            error ? reject(error) : resolve([rows,fields])));
        },
        execute(sql,params=[]) {
          return new Promise((resolve,reject) => guarded.execute(sql,params,(error,rows,fields) =>
            error ? reject(error) : resolve([rows,fields])));
        }
      });
      return guarded;
    } catch (error) {
      await connection.release();
      throw error;
    }
  }
  async function withConnection(work) {
    const connection = await acquireConnection();
    try { return await work(connection); }
    finally { await connection.release(); }
  }
  function dispatch(method,sql,params=[],callback) {
    assertSql(sql);
    if (typeof params === 'function') { callback=params; params=[]; }
    const task = withConnection(async connection => {
      const write = /^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql);
      const invoke = () => new Promise((resolve,reject) => {
        connection[method](sql,params,(error,rows,fields) =>
          error ? reject(error) : resolve([rows,fields]));
      });
      if (!write) return invoke();
      await connection.beginTransaction();
      try {
        const result = await invoke();
        await connection.commit();
        return result;
      } catch (error) {
        try { await connection.rollback(); }
        catch (rollbackError) { throw new AggregateError([error,rollbackError],'TEST_SEED_ROLLBACK_FAILED'); }
        throw error;
      }
    });
    if (typeof callback === 'function') {
      task.then(([rows,fields])=>callback(null,rows,fields),error=>callback(error));
      return;
    }
    return task;
  }
  const query = (...args) => dispatch('query',...args);
  const execute = (...args) => dispatch('execute',...args);
  return Object.freeze({getConnection:acquireConnection,acquireConnection,withConnection,query,execute});
}
module.exports = {createTestSeedWriteExecutor};
