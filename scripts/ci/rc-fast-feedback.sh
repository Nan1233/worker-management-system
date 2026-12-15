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
    if [[ "$hit" == true && -f node_modules/.package-lock.json ]] && { [[ "$area" != desktop ]] || node ../scripts/ci/fast-dependency-audit.cjs --check-desktop; }; then
      echo "CI_DEPENDENCIES $area exact-cache-hit"
    else
      echo "CI_DEPENDENCIES $area clean-install"
      if [[ "$area" == desktop ]]; then
        npm ci --ignore-scripts --no-audit --no-fund --prefer-offline --omit=dev || exit $?
        node ../scripts/ci/fast-dependency-audit.cjs --check-desktop || exit $?
      else
        npm ci --ignore-scripts --no-audit --no-fund --prefer-offline || exit $?
      fi
    fi
    rm -rf node_modules/.cache node_modules/.tmp
    echo "CI_INSTALL_END $area duration_s=$((SECONDS-begin))"
  )
}
backend() { (cd backend; node --v8-pool-size=1 --test --test-concurrency=1 tests/inspection-k2-workbook.test.js tests/shared-machine-accounting-flow.test.js tests/mai-do-monthly-summary.test.js tests/can-quantity-detail-regression.test.js tests/common-process-excel-row-values.test.js tests/can-ep-machine-policy.test.js tests/dashboard-plan-accounting.contract.test.js tests/gc-monthly-score-summary.test.js tests/xlbv-workbook-arithmetic.test.js tests/xlbv-mapping-candidate.test.js tests/xlbv-persistence.test.js tests/xlbv-saved-summary.test.js tests/xlbv-workbook-sheets.test.js tests/task16-master-validation.test.js tests/submit-profiler.test.js tests/task16-persistence-duplicate.test.js tests/production-temp-facade-atomicity.test.js tests/production-temp-audit-existence.test.js); }
frontend_unit() { (cd frontend; node --v8-pool-size=1 --test --test-concurrency=1 tests/k2-form-edit.behavior.test.cjs tests/worker-home-stats.test.cjs tests/worker-monthly-process-summary.contract.test.cjs tests/manager-reports-presentation.test.cjs tests/report-edit-parity.test.cjs tests/xlbv-form-contract.test.cjs tests/worker-report-gc-duration.behavior.test.cjs tests/master-data-save.test.cjs tests/worker-report-edit-payload.test.cjs tests/admin-workers-form.test.cjs tests/manager-reports-bulk.test.cjs tests/manager-bulk-detail-race.contract.test.cjs tests/manager-bulk-selection-scope.contract.test.cjs tests/manager-bulk-stale-reload.contract.test.cjs tests/manager-pending-performance.contract.test.cjs tests/manager-pending-stale-actions.contract.test.cjs tests/phase5-approval-outcome-refresh.test.cjs); }
frontend_typecheck() { (cd frontend; node --v8-pool-size=1 node_modules/typescript/bin/tsc -b --pretty false); }
# Restore default heap sizing: run 49455986453 showed no wall-time benefit.
# Limit background V8 worker pools in competing lanes, not the lint process.
# Preserve every test, independent process and exit code.
frontend_lint() { (cd frontend; TIMING=1 /usr/bin/time -f 'FAST_LINT_RESOURCE wall=%e user=%U sys=%S max_rss_kib=%M' node node_modules/eslint/bin/eslint.js . --concurrency off --stats --format ../scripts/ci/fast-eslint-profile.cjs); }
desktop() { (cd desktop; node --v8-pool-size=1 --test --test-concurrency=1 tests/production-calculation-engine.test.cjs tests/workbook1-process-export.test.cjs tests/mai-do-december-formula-golden.test.cjs); }
# Validation-focus regression runs in report-edit-parity above; retain full acceptance scope.
# Restore equal-priority scheduling: run 49453147912 demonstrated that
# two lint workers plus nice increased the critical path to 35 seconds.
# Independent dependency trees; one install per area. Each lane waits for its
# own install, rather than making every test wait for the slowest install.
backend_lane() { install backend && backend; }
desktop_lane() { install desktop && desktop; }
frontend_lane() {
  install frontend || return $?
  # The frontend test commands read the same installed dependencies; only
  # typecheck writes TS build metadata. They do not share mutable test outputs.
  pids=(); labels=()
  # Start the measured critical path first; retain every command and exit code.
  if [[ "${FAST_LANE:-all}" == all ]]; then start frontend-lint frontend_lint; fi
  start frontend-typecheck frontend_typecheck
  start frontend-unit frontend_unit
  join_all
}
[[ "${SCOPE_BACKEND:-}" =~ ^(true|false)$ && "${SCOPE_FRONTEND:-}" =~ ^(true|false)$ && "${SCOPE_DESKTOP:-}" =~ ^(true|false)$ ]] || { echo "Invalid scope"; exit 1; }
# The dedicated lint sibling uses an isolated exact closure archive and full lint command.
# Core owns every regression and contract, plus typecheck. GitHub requires both
# sibling jobs; neither can mask failure or cancel the other.
case "${FAST_LANE:-all}" in
  lint)
    if [[ "$SCOPE_FRONTEND" == true ]]; then
      if [[ "${CACHE_LINT:-false}" == true ]] && (cd frontend; node ../scripts/ci/fast-lint-dependencies.cjs check); then
        echo "CI_DEPENDENCIES lint exact-cache-hit"
        start frontend-lint frontend_lint
        join_all
      else
        echo "CI_DEPENDENCIES lint clean-install"
        (cd frontend; npm ci --ignore-scripts --no-audit --no-fund --prefer-offline)
        # Cold migration proves full-tree vs closure parity before the new archive is saved.
        export FAST_LINT_PARITY_FILE="$RUNNER_TEMP/fast-lint-full.json"
        frontend_lint
        tar --zstd -cf "$RUNNER_TEMP/fast-lint-full.tar.zst" -C frontend node_modules
        (cd frontend; node ../scripts/ci/fast-lint-dependencies.cjs prune)
        tar --zstd -cf "$RUNNER_TEMP/fast-lint-only.tar.zst" -C frontend node_modules
        echo "FAST_LINT_ARCHIVE_BYTES full=$(stat -c%s "$RUNNER_TEMP/fast-lint-full.tar.zst") closure=$(stat -c%s "$RUNNER_TEMP/fast-lint-only.tar.zst")"
        export FAST_LINT_PARITY_FILE="$RUNNER_TEMP/fast-lint-only.json"
        start frontend-lint frontend_lint
        join_all
        cmp "$RUNNER_TEMP/fast-lint-full.json" "$RUNNER_TEMP/fast-lint-only.json"
        echo "FAST_LINT_FULL_PARITY_PASS $(cat "$RUNNER_TEMP/fast-lint-only.json")"
        unset FAST_LINT_PARITY_FILE
      fi
    else
      echo "No affected frontend lint executed; this is not a lint PASS." >> "$GITHUB_STEP_SUMMARY"
    fi
    exit 0
    ;;
  core|all) ;;
  *) echo "Invalid FAST_LANE"; exit 1 ;;
esac
if [[ "$SCOPE_FRONTEND" == true ]]; then start frontend frontend_lane; fi
if [[ "$SCOPE_BACKEND" == true ]]; then start backend backend_lane; fi
if [[ "$SCOPE_DESKTOP" == true ]]; then start desktop desktop_lane; fi
if ((${#pids[@]} == 0)); then echo "No affected module tests executed; this is not a test PASS." >> "$GITHUB_STEP_SUMMARY"; fi
# These dependency-free contract tests no longer serialize cache restore.
# They are still run on every invocation and joined even on failure.
start scope-contracts node --test scripts/ci/rc-fast-scope.test.cjs scripts/ci/task16d-coordination.test.cjs
join_all
echo "FAST development feedback only; FULL acceptance remains mandatory." >> "$GITHUB_STEP_SUMMARY"
