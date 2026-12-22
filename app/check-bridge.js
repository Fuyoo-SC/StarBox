// Prints the version of a bridge already listening on 127.0.0.1:8787 (nothing when none).
'use strict';
const http = require('http');
const req = http.get('http://127.0.0.1:8787/api/status', function (res) {
  let b = '';
  res.on('data', function (c) { b += c; });
  res.on('end', function () {
    try {
      const j = JSON.parse(b);
      if (j && j.version && j.urls) console.log(j.version);
    } catch (_) {}
    process.exit(0);
  });
});
req.on('error', function () { process.exit(0); });
req.setTimeout(1200, function () { process.exit(0); });
