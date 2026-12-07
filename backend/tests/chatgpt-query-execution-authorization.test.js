'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { authorizeKtcChatgptQuery } = require('../services/chatgptQueryExecutionAuthorization');

function deps(overrides = {}) {
  return {
    hasPermission: async () => true,
    getActorProcessScope: async () => ({type:'LIMITED',processIds:new Set([1,2])}),
    assertProcessScope: async (_actor,id) => {
      if (![1,2].includes(Number(id))) throw Object.assign(new Error('forbidden'),{code:'PROCESS_SCOPE_FORBIDDEN',status:403});
    },
    ...overrides,
  };
}

test('requires the mapped effective KTC permission', async () => {
  await assert.rejects(
    authorizeKtcChatgptQuery({queryId:'reports.approved.list',actor:{id:7,role:'manager'},dependencies:deps({hasPermission:async()=>false})}),
    {code:'PERMISSION_DENIED',status:403}
  );
});

test('checks requested process against actor scope', async () => {
  await assert.rejects(
    authorizeKtcChatgptQuery({queryId:'reports.summary',actor:{id:7,role:'manager'},filters:{process_id:9},dependencies:deps()}),
    {code:'PROCESS_SCOPE_FORBIDDEN',status:403}
  );
});

test('returns scope for mandatory application to SQL when no process filter is supplied', async () => {
  const result = await authorizeKtcChatgptQuery({
    queryId:'reports.summary',actor:{id:7,role:'manager'},filters:{},
    dependencies:deps({getActorProcessScope:async()=>({type:'LIMITED',processIds:new Set([1,2])})})
  });
  assert.equal(result.permission,'STATISTICS_VIEW');
  assert.deepEqual([...result.scope.processIds],[1,2]);
  assert.equal(result.requestedProcessId,null);
});

test('rejects worker role before permission or database scope lookup', async () => {
  await assert.rejects(
    authorizeKtcChatgptQuery({queryId:'reports.summary',actor:{id:9,role:'worker'},dependencies:deps()}),
    {code:'ROLE_NOT_ALLOWED',status:403}
  );
});
