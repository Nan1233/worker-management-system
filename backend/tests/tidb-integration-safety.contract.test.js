'use strict';

// Make the fail-closed TiDB target and workflow contract tests part of the
// standard backend "npm test" suite without requiring database credentials.
require('./tidb-integration-safety.test.cjs');
require('./tidb-integration-workflow.test.cjs');
require('./tidb-integration-harness.contract.test.cjs');
require('./tidb-integration-sql-runner.test.js');
