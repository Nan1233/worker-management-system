'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'../cloudflare-mcp-oauth.js'),'utf8');
const transformed=src.replace(/^import .*;\s*$/gm,'').replace('export default {','globalThis.entry = {')+'\nglobalThis.policy={enabled,trustedRequest,allowedUser};';
function load(rows=[{id:7,role:'super_admin',status:'active'}]){
  const ctx={process:{env:{}},OAuthProvider:class{constructor(options){this.options=options;}fetch(){return 'provider';}},worker:{fetch(){return 'backend';}},db:{promise(){return{query:async()=>[rows]};}},permissionService:{hasPermission:async()=>true},mcpRoutes:{toolDefinitions:[]},Response,Headers,Request,URL,TextDecoder,console};
  vm.createContext(ctx);vm.runInContext(transformed,ctx);return ctx;
}
const env={KTC_ENVIRONMENT:'test',KTC_MCP_OAUTH_ENABLED:'true',OAUTH_KV:{},KTC_MCP_ALLOWED_USER_ID:'7'};
const req={clientId:'https://chatgpt.com/oauth/client.json',redirectUri:'https://chatgpt.com/connector_platform_oauth_redirect',resource:'https://ktc-be-test.nan978971.workers.dev/mcp',issuer:'https://ktc-be-test.nan978971.workers.dev',responseType:'code',codeChallengeMethod:'S256',codeChallenge:'A'.repeat(43),state:'state',scope:['mcp:read']};
test('feature gate requires TEST, enabled flag, KV and selected account',()=>{
  const {policy}=load();assert.equal(policy.enabled(env),true);
  for(const override of [{KTC_ENVIRONMENT:'production'},{KTC_MCP_OAUTH_ENABLED:'false'},{OAUTH_KV:null},{KTC_MCP_ALLOWED_USER_ID:''}])assert.equal(policy.enabled({...env,...override}),false);
});
test('authorization binds exact ChatGPT client, callback, resource, issuer, PKCE and scope',()=>{
  const {policy}=load();assert.equal(policy.trustedRequest(req),true);
  for(const override of [{clientId:'https://example.com/client.json'},{redirectUri:'https://chatgpt.com.evil.example/'},{resource:'https://ktc-backend.nan978971.workers.dev/mcp'},{issuer:'https://evil.example'},{responseType:'token'},{codeChallengeMethod:'plain'},{codeChallenge:'bad'},{state:''},{scope:['mcp:write']},{scope:['mcp:read','mcp:write']}])assert.equal(policy.trustedRequest({...req,...override}),false);
});
test('every tool call rechecks selected active superadmin against DB',async()=>{
  assert.equal(await load().policy.allowedUser(7,env),true);
  assert.equal(await load().policy.allowedUser(8,env),false);
  assert.equal(await load([{id:7,role:'admin',status:'active'}]).policy.allowedUser(7,env),false);
  assert.equal(await load([{id:7,role:'super_admin',status:'inactive'}]).policy.allowedUser(7,env),false);
});
test('non-MCP traffic stays on backend, disabled OAuth returns 404',async()=>{
  const {entry}=load();
  assert.equal(await entry.fetch(new Request('https://ktc-be-test.nan978971.workers.dev/api/health'),{},{}),'backend');
  assert.equal((await entry.fetch(new Request('https://ktc-be-test.nan978971.workers.dev/mcp'),{},{})).status,404);
  assert.equal((await entry.fetch(new Request('https://ktc-backend.nan978971.workers.dev/mcp'),env,{})).status,404);
});
