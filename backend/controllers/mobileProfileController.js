const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const isCloudflareWorker =
  process.env.KTC_CLOUDFLARE_WORKER === "true" ||
  Boolean(globalThis.__KTC_CLOUDFLARE_WORKER);

function deploymentEnvironment(){
 const value=String(process.env.KTC_ENVIRONMENT||'').trim().toLowerCase();
 if(['test','main','production'].includes(value)) return value;
 const error=new Error('Mobile credential environment is required');error.status=503;error.code='MOBILE_CREDENTIAL_ENVIRONMENT_INVALID';error.isPublic=true;throw error;
}
function expectedMobileCredential(req){
 const environment=deploymentEnvironment();
 const supplied=String(req?.query?.credential||'').trim();
 const secret=String(process.env.KTC_MOBILE_QR_SECRET||'').trim();
 if(secret.length<32){const error=new Error('Mobile QR credential is unavailable');error.status=503;error.code='MOBILE_CREDENTIAL_UNAVAILABLE';error.isPublic=true;throw error;}
 const expected=environment+'.'+crypto.createHmac('sha256',secret).update('ios-profile:'+environment).digest('hex');
 const valid=supplied.length===expected.length && crypto.timingSafeEqual(Buffer.from(supplied),Buffer.from(expected));
 if(!valid){const error=new Error('Mobile QR credential is invalid for this environment');error.status=401;error.code='MOBILE_CREDENTIAL_ENVIRONMENT_MISMATCH';error.isPublic=true;throw error;}
 return environment;
}

function getIosProfilePath() {
  return path.resolve(
    __dirname,
    "..",
    "mobile",
    "ios",
    "KTC-Production-Control.mobileconfig",
  );
}

/**
 * Public iPhone configuration-profile delivery endpoint.
 *
 * Keep this endpoint unauthenticated: it is intended to be opened directly
 * from iPhone Camera/Safari or shared as a QR/Zalo link before the user has
 * signed in to KTC.
 *
 * Apple recognises a configuration profile delivered over HTTPS when the
 * response MIME type is application/x-apple-aspen-config.  Do not return a
 * SPA page, JSON wrapper, redirect or Content-Disposition attachment here.
 */
exports.deliverIosProfile = (req, res, next) => {
  try { expectedMobileCredential(req); } catch (error) { return next(error); }
  if (isCloudflareWorker) {
    const error = new Error("Hồ sơ cài đặt iPhone chưa được hỗ trợ trực tiếp trên Cloudflare Worker");
    error.status = 501;
    error.code = "IOS_PROFILE_UNSUPPORTED_ON_CLOUDFLARE";
    error.isPublic = true;
    return next(error);
  }

  const iosProfilePath = getIosProfilePath();
  fs.access(iosProfilePath, fs.constants.R_OK, (error) => {
    if (error) {
      error.status = 503;
      error.code = "IOS_PROFILE_UNAVAILABLE";
      error.isPublic = true;
      error.message = "Hồ sơ cài đặt iPhone hiện chưa sẵn sàng";
      return next(error);
    }

    res.setHeader("Content-Type", "application/x-apple-aspen-config");
    res.setHeader("Cache-Control", "private, no-store, max-age=0");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.setHeader("X-KTC-Mobile-Profile", "ios-webclip-v1");

    return res.sendFile(iosProfilePath);
  });
};

/**
 * Tiny human-readable helper page.  QR codes should normally point directly
 * to /api/mobile/ios-profile; this page is useful when the link is shared in
 * chat and the user wants an explicit install button.
 */
exports.getIosInstallPage = (req, res, next) => {
  let credential; try { expectedMobileCredential(req); credential=encodeURIComponent(String(req.query.credential)); } catch(error) { return next(error); }
  const profileUrl = "/api/mobile/ios-profile?credential="+credential;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.send(`<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <meta name="color-scheme" content="light dark" />
  <title>Cài KTC trên iPhone</title>
  <style>
    :root { font-family: -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; color-scheme: light dark; }
    body { margin:0; min-height:100dvh; display:grid; place-items:center; background:#0b1118; color:#f4f7fa; }
    main { width:min(92vw,440px); box-sizing:border-box; padding:28px; border-radius:22px; background:#121a24; border:1px solid #314153; }
    h1 { margin:0 0 10px; font-size:24px; }
    p { margin:0 0 22px; color:#b8c2ce; line-height:1.55; }
    a { display:flex; min-height:52px; align-items:center; justify-content:center; border-radius:14px; background:#4f8fcf; color:#fff; font-weight:700; text-decoration:none; }
    small { display:block; margin-top:18px; color:#8290a0; line-height:1.45; }
  </style>
</head>
<body>
  <main>
    <h1>KTC Production Control</h1>
    <p>Cài biểu tượng KTC lên màn hình chính iPhone bằng hồ sơ cấu hình của công ty.</p>
    <a href="${profileUrl}">Tải hồ sơ cài đặt KTC</a>
    <small>Sau khi iPhone nhận hồ sơ, mở Cài đặt → Hồ sơ đã tải về → Cài đặt. Apple luôn yêu cầu người dùng xác nhận bước cài đặt.</small>
  </main>
</body>
</html>`);
};

exports._test={deploymentEnvironment,expectedMobileCredential};
