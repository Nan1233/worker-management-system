#!/usr/bin/env bash
set -euo pipefail
# All child groups are joined even on failure. No result cache or skipped failure.
declare -a pids=() labels=()
start() {
  local label="$1"; shift
  (
    local begin=$SECONDS rc=0
    echo "CI_START $label"
    "$@" || rc=$?
    echo "CI_END $label exit=$rc duration_s=$((SECONDS-begin))"
    exit "$rc"
  ) &
  pids+=("$!")
  labels+=("$label")
}
join_all() {
  local failed=0 rc i
  for i in "${!pids[@]}"; do
    rc=0; wait "${pids[i]}" || rc=$?
    echo "CI_RESULT ${labels[i]} exit=$rc"
    if ((rc != 0)); then failed=1; fi
  done
  pids=(); labels=()
  return "$failed"
}
cleanup() {
  local pid
  for pid in "${pids[@]}"; do
    # Terminate the entire descendant tree on interruption.
    terminate_tree "$pid"
  done
  for pid in "${pids[@]}"; do wait "$pid" || true; done
  if [[ -n "${FAST_BACKEND_DONE_FILE:-}" ]]; then rm -f "$FAST_BACKEND_DONE_FILE"; fi
}
terminate_tree() {
  local child
  for child in $(pgrep -P "$1" || true); do terminate_tree "$child"; done
  kill -TERM "$1" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
install() {
  local area="$1" hit begin=$SECONDS
  case "$area" in
    backend) hit="${CACHE_BACKEND:-false}";;
    frontend) hit="${CACHE_FRONTEND:-false}";;
    desktop) hit="${CACHE_DESKTOP:-false}";;
    *) return 1;;
  esac
  (
    cd "$area"
    # Exact-key hit only; no fallback to another lockfile/runtime.
    # Missing installation metadata always falls back to a clean install.
    if [[ "$hit" == true && -f node_modules/.package-lock.json ]]; then
      echo "CI_DEPENDENCIES $area exact-cache-hit"
    else
      echo "CI_DEPENDENCIES $area clean-install"
      npm ci --ignore-scripts --no-audit --no-fund --prefer-offline || exit $?
    fi
    rm -rf node_modules/.cache node_modules/.tmp
    echo "CI_INSTALL_END $area duration_s=$((SECONDS-begin))"
  )
}
backend() { (cd backend; node --test --test-concurrency=1 tests/inspection-k2-workbook.test.js tests/shared-machine-accounting-flow.test.js tests/mai-do-monthly-summary.test.js tests/can-quantity-detail-regression.test.js tests/common-process-excel-row-values.test.js tests/can-ep-machine-policy.test.js tests/dashboard-plan-accounting.contract.test.js tests/gc-monthly-score-summary.test.js tests/xlbv-workbook-arithmetic.test.js tests/xlbv-mapping-candidate.test.js tests/xlbv-persistence.test.js tests/xlbv-saved-summary.test.js tests/xlbv-workbook-sheets.test.js tests/task16-master-validation.test.js tests/submit-profiler.test.js tests/task16-persistence-duplicate.test.js tests/production-temp-facade-atomicity.test.js tests/production-temp-audit-existence.test.js); }
frontend_unit() { (cd frontend; node --test --test-concurrency=1 tests/k2-form-edit.behavior.test.cjs tests/worker-home-stats.test.cjs tests/worker-monthly-process-summary.contract.test.cjs tests/manager-reports-presentation.test.cjs tests/report-edit-parity.test.cjs tests/xlbv-form-contract.test.cjs tests/worker-report-gc-duration.behavior.test.cjs); }
frontend_typecheck() { (cd frontend; node node_modules/typescript/bin/tsc -b --pretty false); }
frontend_lint() { (cd frontend; TIMING=1 node node_modules/eslint/bin/eslint.js . --concurrency off); }
desktop() { (cd desktop; node --test --test-concurrency=1 tests/production-calculation-engine.test.cjs tests/workbook1-process-export.test.cjs tests/mai-do-december-formula-golden.test.cjs); }
# Validation-focus regression runs in report-edit-parity above; retain full acceptance scope.
# Restore equal-priority scheduling: run 49453147912 demonstrated that
# two lint workers plus nice increased the critical path to 35 seconds.
# Independent dependency trees; one install per area. Each lane waits for its
# own install, rather than making every test wait for the slowest install.
backend_lane() {
  local rc=0
  install backend && backend || rc=$?
  # Signal even on failure; the frontend unit lane must still execute.
  if [[ -n "${FAST_BACKEND_DONE_FILE:-}" ]]; then : > "$FAST_BACKEND_DONE_FILE"; fi
  return "$rc"
}
frontend_unit_after_backend() {
  if [[ -n "${FAST_BACKEND_DONE_FILE:-}" ]]; then
    local deadline=$((SECONDS+15))
    while [[ ! -f "$FAST_BACKEND_DONE_FILE" && $SECONDS -lt $deadline ]]; do sleep 0.1; done
  fi
  frontend_unit
}
desktop_lane() { install desktop && desktop; }
frontend_lane() {
  install frontend || return $?
  # The frontend test commands read the same installed dependencies; only
  # typecheck writes TS build metadata. They do not share mutable test outputs.
  pids=(); labels=()
  # Start the measured critical path first; retain every command and exit code.
  start frontend-lint frontend_lint
  start frontend-typecheck frontend_typecheck
  start frontend-unit frontend_unit_after_backend
  join_all
}
[[ "${SCOPE_BACKEND:-}" =~ ^(true|false)$ && "${SCOPE_FRONTEND:-}" =~ ^(true|false)$ && "${SCOPE_DESKTOP:-}" =~ ^(true|false)$ ]] || { echo "Invalid scope"; exit 1; }
# On full scope, limit initial CPU-heavy work to four processes without
# changing test coverage or ESLint worker count. The backend completion marker
# is private to this invocation and is never a test-result cache.
FAST_BACKEND_DONE_FILE=''
if [[ "$SCOPE_BACKEND" == true && "$SCOPE_FRONTEND" == true && "$SCOPE_DESKTOP" == true ]]; then
  FAST_BACKEND_DONE_FILE=$(mktemp)
  rm -f "$FAST_BACKEND_DONE_FILE"
fi
if [[ "$SCOPE_FRONTEND" == true ]]; then start frontend frontend_lane; fi
if [[ "$SCOPE_BACKEND" == true ]]; then start backend backend_lane; fi
if [[ "$SCOPE_DESKTOP" == true ]]; then start desktop desktop_lane; fi
if ((${#pids[@]} == 0)); then echo "No affected module tests executed; this is not a test PASS." >> "$GITHUB_STEP_SUMMARY"; fi
join_all
echo "FAST development feedback only; FULL acceptance remains mandatory." >> "$GITHUB_STEP_SUMMARY"
