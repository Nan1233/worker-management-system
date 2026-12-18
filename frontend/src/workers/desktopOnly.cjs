'use strict';
function unavailable(){throw new Error('Desktop-only Excel adapter unavailable in browser');}
module.exports={readDesktopWorkerTemplate:unavailable,templatePath:unavailable,loadTemplate:unavailable,buildStreamingSummary:unavailable,loadSharedResource:unavailable};
