const inFlight = new Map();

const RECENT_TTL_MS = Math.max(
  3000,
  Number(process.env.EXPORT_DUPLICATE_WINDOW_MS || 5000)
);

function getIdentity(req) {
  return String(
    req.user?.id ??
    req.user?.user_id ??
    req.user?.employee_code ??
    req.ip ??
    'anonymous'
  );
}

function getRequestKey(req) {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const date = String(body.date || body.yearMonth || req.query?.date || '').trim();
  const processId = String(
    body.processId ?? req.query?.processId ?? ''
  ).trim();
  const groupCode = String(
    body.groupCode ?? req.query?.groupCode ?? ''
  ).trim();

  return `${req.method}:${req.path}:${getIdentity(req)}:${date}:${processId}:${groupCode}`;
}

function exportRequestGuard(req, res, next) {
  const key = getRequestKey(req);
  const now = Date.now();
  const existing = inFlight.get(key);

  if (existing && existing.expiresAt > now) {
    res.setHeader(
      'Retry-After',
      String(Math.max(1, Math.ceil((existing.expiresAt - now) / 1000)))
    );

    return res.status(409).json({
      success: false,
      code: 'EXPORT_REQUEST_IN_PROGRESS',
      message:
        'Yêu cầu xuất Excel giống nhau đang được xử lý hoặc vừa hoàn tất. Vui lòng chờ trước khi thử lại.'
    });
  }

  const entry = {
    expiresAt: now + RECENT_TTL_MS
  };

  inFlight.set(key, entry);

  const release = () => {
    const current = inFlight.get(key);
    if (current !== entry) return;
    inFlight.delete(key);
  };

  // Chỉ giữ khóa khi request thật sự còn đang chạy.
  // Khi response đã kết thúc, request cùng loại được phép chạy lại ngay.
  res.once('finish', release);
  res.once('close', release);

  // Safety TTL: tránh khóa vô hạn nếu process/request chết bất thường.
  const timer = setTimeout(() => {
    const current = inFlight.get(key);
    if (current === entry) inFlight.delete(key);
  }, RECENT_TTL_MS);
  timer.unref?.();

  return next();
}

module.exports = { exportRequestGuard };