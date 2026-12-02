const crypto = require('crypto');

const ensureWorkerTechnicalPassword = (req, _res, next) => {
  if (String(req.body?.role || '').trim() === 'worker' && !String(req.body?.password || '')) req.body.password = crypto.randomBytes(32).toString('hex');
  next();
};

module.exports = ensureWorkerTechnicalPassword;
