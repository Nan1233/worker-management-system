const startupDiag = require('../services/desktopStartupDiagnosticsService');

exports.submitAnonymous = async (req, res) => {
  try {
    // user_id=0 means no account is associated with this startup.
    const id = await startupDiag.submit(0, req.body);
    if (id === null) return res.status(400).json({ success: false, code: 'INVALID_STARTUP_DIAGNOSTICS' });
    return res.status(201).json({ success: true, id });
  } catch (error) {
    console.error('ANONYMOUS_STARTUP_SAVE_FAILED', String(error?.code || 'DB_ERROR'));
    return res.status(503).json({ success: false, code: 'STARTUP_DIAGNOSTICS_UNAVAILABLE' });
  }
};

exports.submitAuthenticated = async (req, res) => {
  const userId = Number(req.user?.id);
  if (!Number.isSafeInteger(userId) || userId <= 0) return res.status(401).json({ success: false });
  try {
    const id = await startupDiag.submit(userId, req.body);
    if (id === null) return res.status(400).json({ success: false, code: 'INVALID_STARTUP_DIAGNOSTICS' });
    return res.status(201).json({ success: true, id });
  } catch (error) {
    console.error('DESKTOP_STARTUP_SAVE_FAILED', String(error?.code || 'DB_ERROR'));
    return res.status(503).json({ success: false, code: 'STARTUP_DIAGNOSTICS_UNAVAILABLE' });
  }
};

exports.getMine = async (req, res) => {
  const userId = Number(req.user?.id);
  if (!Number.isSafeInteger(userId) || userId <= 0) return res.status(401).json({ success: false });
  try { return res.json({ success: true, data: await startupDiag.recent(10, userId) }); }
  catch (error) { return res.status(503).json({ success: false, code: 'STARTUP_DIAGNOSTICS_UNAVAILABLE' }); }
};

exports.getAll = async (req, res) => {
  try { return res.json({ success: true, data: await startupDiag.recent(req.query?.limit) }); }
  catch (error) {
    console.error('DESKTOP_STARTUP_LIST_FAILED', String(error?.code || 'DB_ERROR'));
    return res.status(503).json({ success: false, code: 'STARTUP_DIAGNOSTICS_UNAVAILABLE' });
  }
};
