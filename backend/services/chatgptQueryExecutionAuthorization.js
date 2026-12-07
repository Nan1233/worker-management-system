'use strict';

const { getQueryAuthorization } = require('./chatgptQueryAuthorization');
const { hasPermission } = require('./permissionService');
const { getActorProcessScope, assertProcessScope } = require('./processAuthorizationService');

function authorizationError(status, code, message) {
  return Object.assign(new Error(message), { status, statusCode: status, code, isPublic: true });
}

/**
 * Resolve effective KTC permission and process scope for a saved ChatGPT query.
 * Call this after verifyToken and before invoking any query executor.
 * The returned scope must be applied to every SQL template that reads process data.
 */
async function authorizeKtcChatgptQuery({ queryId, actor, filters = {}, dependencies = {} }) {
  const policy = getQueryAuthorization(queryId, actor);
  if (!policy.allowed) {
    throw authorizationError(403, policy.reason, 'Tài khoản không được phép sử dụng truy vấn này');
  }

  const checkPermission = dependencies.hasPermission || hasPermission;
  const loadScope = dependencies.getActorProcessScope || getActorProcessScope;
  const checkProcess = dependencies.assertProcessScope || assertProcessScope;

  if (!(await checkPermission(actor, policy.permission))) {
    throw authorizationError(403, 'PERMISSION_DENIED', 'Tài khoản thiếu quyền KTC cần thiết');
  }

  const scope = await loadScope(actor);
  if (filters.process_id !== undefined && filters.process_id !== null) {
    await checkProcess(actor, filters.process_id);
  }

  return Object.freeze({
    queryId,
    permission: policy.permission,
    scope,
    // SQL executors must always apply this scope; a caller filter may only narrow it.
    requestedProcessId: filters.process_id ?? null,
  });
}

module.exports = { authorizeKtcChatgptQuery, authorizationError };
