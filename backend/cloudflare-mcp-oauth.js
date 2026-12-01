// Experimental TEST-only adapter. Activation requires a reviewed dependency lock,
// a real OAuth conformance/smoke test and explicit configuration. Never activate on MAIN.
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import worker from './cloudflare-worker.js';
import db from './config/db.js';
import mcpRoutes from './routes/mcpReadOnlyRoutes.js';
import permissionService from './services/permissionService.js';

// Preserve the original entrypoint's no-bootstrap policy.
process.env.KTC_RUN_MASTER_DATA_BOOTSTRAP = 'false';
const ORIGIN = 'https://ktc-be-test.nan978971.workers.dev';
const RESOURCE = ORIGIN + '/mcp';
const CLIENT = 'https://chatgpt.com/oauth/client.json';
const REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';
const SCOPE = 'mcp:read';
const paths = new Set(['/mcp','/mcp/','/mcp-authorize','/mcp-oauth/token',
  '/.well-known/oauth-authorization-server','/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp']);
const headers = {
  'Cache-Control':'no-store',
  'Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};
const plain = (text,status=400) => new Response(text,{status,headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}});
const json = (data,status=200) => Response.json(data,{status,headers});
function enabled(env) {
  return env.KTC_ENVIRONMENT === 'test' && env.KTC_MCP_OAUTH_ENABLED === 'true' &&
    Boolean(env.OAUTH_KV) && /^[1-9][0-9]{0,15}$/.test(String(env.KTC_MCP_ALLOWED_USER_ID || ''));
}
function trustedRequest(req) {
  return req.clientId === CLIENT && req.redirectUri === REDIRECT &&
    req.resource === RESOURCE && req.issuer === ORIGIN && req.responseType === 'code' &&
    req.codeChallengeMethod === 'S256' && typeof req.codeChallenge === 'string' &&
    /^[A-Za-z0-9_-]{43}$/.test(req.codeChallenge) && typeof req.state === 'string' && req.state.length>0 &&
    Array.isArray(req.scope) && req.scope.length === 1 && req.scope[0] === SCOPE;
}
async function allowedUser(id,env) {
  const allowed=Number(env.KTC_MCP_ALLOWED_USER_ID);
  if(!Number.isSafeInteger(id)||id<=0||id!==allowed)return false;
  const [rows]=await db.promise().query('SELECT id,role,status FROM users WHERE id=? LIMIT 1',[id]);
  const user=rows?.[0];
  if(!user||user.status!=='active'||user.role!=='super_admin')return false;
  return Boolean(await permissionService.hasPermission({id,role:'admin',is_super_admin:true},'REPORT_PENDING_VIEW'));
}
async function readLimited(request,max=16384) {
  if(!request.body)return '';
  const reader=request.body.getReader();
  const chunks=[];let size=0;
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>max){await reader.cancel();throw new Error('Request too large');}
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function loginPage(handle) {
  return '<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>KTC - Cấp quyền đọc</title>'+
    '<h1>Kết nối ChatGPT với KTC</h1><p>Chỉ cấp quyền đọc báo cáo Mài, Đo đang chờ duyệt. TEST hiện có thể kết nối dữ liệu thật. Chỉ tiếp tục nếu bạn được công ty cho phép.</p>'+
    '<p>Ứng dụng nhận quyền: ChatGPT (chatgpt.com). Phạm vi: mcp:read.</p>'+
    '<form method="post" action="/mcp-authorize"><input type="hidden" name="handle" value="'+escapeHtml(handle)+'">'+
    '<p><label>Tài khoản quản lý <input name="username" autocomplete="username" maxlength="100" required></label></p>'+
    '<p><label>Mật khẩu <input name="password" type="password" autocomplete="current-password" maxlength="512" required></label></p>'+
    '<button name="decision" value="approve">Đăng nhập và cấp quyền đọc</button> <button name="decision" value="deny" formnovalidate>Từ chối</button></form></html>';
}
// Reuse the existing management login path, including its password checks and
// account/network rate limiters. Do not forward any existing browser cookies.
// The temporary login session is revoked before issuing an OAuth grant.
async function authenticate(request,env,ctx,username,password) {
  if(typeof username!=='string'||typeof password!=='string'||!username.trim()||!password||username.length>100||password.length>512)return null;
  const loginHeaders=new Headers({'Content-Type':'application/json','User-Agent':'KTC-MCP-OAuth'});
  // Only carry edge-supplied connecting IP; never pass an arbitrary incoming XFF chain.
  const ip=request.headers.get('CF-Connecting-IP');
  if(ip){loginHeaders.set('CF-Connecting-IP',ip);loginHeaders.set('X-Forwarded-For',ip);}
  const result=await worker.fetch(new Request(ORIGIN+'/api/auth/login',{method:'POST',headers:loginHeaders,
    body:JSON.stringify({username:username.trim(),password,access_type:'management'})}),env,ctx);
  if(!result.ok)return null;
  const body=await result.json();
  const cookies=typeof result.headers.getSetCookie==='function'?result.headers.getSetCookie():[result.headers.get('Set-Cookie')||''];
  const refreshCookie=cookies.find(x=>x.startsWith('ktc_refresh_token='))?.split(';',1)[0];
  if(!refreshCookie)return null;
  const revoked=await worker.fetch(new Request(ORIGIN+'/api/auth/logout',{method:'POST',
    headers:{'Content-Type':'application/json','Cookie':refreshCookie},body:'{}'}),env,ctx);
  if(!revoked.ok)return null;
  const id=Number(body?.user?.id);
  return body?.success===true&&body?.user?.is_super_admin===true&&await allowedUser(id,env)?id:null;
}
function secureHeaders(initial) {
  const h=new Headers(initial);
  for(const [key,value] of Object.entries(headers))h.set(key,value);
  return h;
}
async function authorize(request,env,ctx) {
  if(new URL(request.url).pathname!=='/mcp-authorize')return plain('Not found',404);
  const oauth=env.OAUTH_PROVIDER;
  try {
    if(request.method==='GET'){
      const parsed=await oauth.parseAuthRequest(request);
      if(!trustedRequest(parsed))return plain('Unapproved client, callback or scope',403);
      const consent=await oauth.beginConsent(parsed);
      const h=secureHeaders(consent.headers);h.set('Content-Type','text/html; charset=utf-8');
      return new Response(loginPage(consent.handle),{headers:h});
    }
    if(request.method!=='POST')return plain('Method not allowed',405);
    if(request.headers.get('Origin')!==ORIGIN||
      !String(request.headers.get('Content-Type')||'').startsWith('application/x-www-form-urlencoded'))return plain('Forbidden',403);
    const form=new URLSearchParams(await readLimited(request));
    const handle=form.get('handle'), decision=form.get('decision');
    if(!handle||form.getAll('handle').length!==1||form.getAll('decision').length!==1)return plain('Invalid request');
    if(decision==='deny'){
      const denied=await oauth.denyConsent(request,handle);
      return new Response(null,{status:302,headers:secureHeaders(denied.headers)});
    }
    if(decision!=='approve'||form.getAll('username').length!==1||form.getAll('password').length!==1)return plain('Invalid request');
    const approved=await oauth.approveConsent(request,handle,{scope:[SCOPE]});
    if(!trustedRequest(approved.request))return plain('Unapproved client or scope',403);
    const id=await authenticate(request,env,ctx,form.get('username'),form.get('password'));
    if(!id)return plain('Không thể xác thực hoặc tài khoản không được cấp quyền MCP. Hãy bắt đầu lại từ ChatGPT.',401);
    const {redirectTo}=await oauth.completeAuthorization({
      request:approved.request,userId:String(id),metadata:{purpose:'ktc-readonly'},
      scope:[SCOPE],props:{userId:id}
    });
    const h=secureHeaders(approved.headers);h.set('Location',redirectTo);
    return new Response(null,{status:302,headers:h});
  } catch {
    // Never expose tokens, credentials, request bodies, provider exceptions or SQL.
    return plain('Authorization failed. Start again from ChatGPT.',400);
  }
}
const versions=['2025-11-25','2025-06-18','2025-03-26'];
async function mcp(request,env,ctx) {
  if(new URL(request.url).pathname!=='/mcp')return plain('Not found',404);
  if(request.method!=='POST')return plain('Method not allowed',405);
  if(request.headers.has('Origin'))return plain('Forbidden',403);
  const id=Number(ctx.props?.userId);
  if(!Array.isArray(ctx.auth?.scope)||!ctx.auth.scope.includes(SCOPE)||!await allowedUser(id,env))return plain('Forbidden',403);
  if(!String(request.headers.get('Content-Type')||'').startsWith('application/json'))return plain('Unsupported media type',415);
  let m;
  try{m=JSON.parse(await readLimited(request));}catch{return json({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}},400);}
  const fail=(code,message)=>json({jsonrpc:'2.0',id:m?.id??null,error:{code,message}});
  const send=result=>json({jsonrpc:'2.0',id:m.id,result});
  if(!m||Array.isArray(m)||m.jsonrpc!=='2.0'||typeof m.method!=='string')return fail(-32600,'Invalid request');
  if(m.id===undefined)return new Response(null,{status:202,headers});
  if(typeof m.id!=='string'&&!Number.isSafeInteger(m.id))return fail(-32600,'Invalid request id');
  if(m.method==='initialize')return send({protocolVersion:versions.includes(m.params?.protocolVersion)?m.params.protocolVersion:versions[0],capabilities:{tools:{}},serverInfo:{name:'ktc-readonly',version:'0.2.0'}});
  if(m.method==='ping')return send({});
  if(m.method==='tools/list')return send({tools:mcpRoutes.toolDefinitions});
  if(m.method!=='tools/call')return fail(-32601,'Method not found');
  const name=m.params?.name;
  if(!mcpRoutes.toolDefinitions.some(t=>t.name===name))return fail(-32602,'Unknown tool');
  try {
    const executor=db.promise();
    const data=await mcpRoutes.runTool(name,m.params.arguments,executor.query.bind(executor));
    console.log(JSON.stringify({type:'ktc_mcp_read',userId:id,tool:name,status:'ok'}));
    return send({content:[{type:'text',text:JSON.stringify(data)}]});
  } catch {
    console.log(JSON.stringify({type:'ktc_mcp_read',userId:id,tool:name,status:'failed'}));
    return send({isError:true,content:[{type:'text',text:'Query failed or invalid arguments'}]});
  }
}
const provider=new OAuthProvider({
  apiRoute:'/mcp',apiHandler:{fetch:mcp},defaultHandler:{fetch:authorize},
  authorizeEndpoint:'/mcp-authorize',tokenEndpoint:'/mcp-oauth/token',
  scopesSupported:[SCOPE],requiredScopes:[SCOPE],
  resourceMetadata:{resource:RESOURCE,authorization_servers:[ORIGIN]},
  clientIdMetadataDocumentEnabled:true,
  accessTokenTTL:900,refreshTokenTTL:28800
});
export default {
  async fetch(request,env,ctx){
    const u=new URL(request.url);
    if(!paths.has(u.pathname)){
      if(u.pathname.startsWith('/mcp/')||u.pathname.startsWith('/mcp-oauth/'))return plain('Not found',404);
      return worker.fetch(request,env,ctx);
    }
    if(u.origin!==ORIGIN||!enabled(env))return plain('Not found',404);
    return provider.fetch(request,env,ctx);
  }
};
