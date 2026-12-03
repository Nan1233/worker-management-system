const MAX_REVIEW_BATCH_SIZE = 100;

function publicValidationError(code, message) {
  const error = new Error(message);
  error.status = 400;
  error.code = code;
  error.isPublic = true;
  return error;
}

function assertReviewBatchSize(targets) {
  const size = Array.isArray(targets) ? targets.length : 0;
  if (size > MAX_REVIEW_BATCH_SIZE) {
    throw publicValidationError(
      'REVIEW_BATCH_TOO_LARGE',
      `Mỗi lần chỉ được xử lý tối đa ${MAX_REVIEW_BATCH_SIZE} báo cáo`
    );
  }
  return size;
}

module.exports = { MAX_REVIEW_BATCH_SIZE, assertReviewBatchSize };
