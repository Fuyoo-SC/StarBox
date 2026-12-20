// Dumps selected parts of one live telemetry frame from the bridge (debug helper).
const http = require('http');
const want = process.argv.slice(2);
http.get('http://127.0.0.1:8787/events', (res) => {
  let buf = '';
  res.on('data', (c) => {
    buf += c.toString();
    const m = buf.match(/event: frame\ndata: (.*)\n\n/);
    if (m) {
      const j = JSON.parse(m[1]);
      const f = j.frame || {};
      const v = (f.vehicle && f.vehicle.state) || {};
      const pick = {};
      for (const k of Object.keys(v)) {
        if (!want.length || want.some((w) => k.toLowerCase().includes(w.toLowerCase()))) pick[k] = v[k];
      }
      console.log(JSON.stringify({
        status: j.status && j.status.status,
        vehicleKeys: Object.keys(v),
        picked: pick,
        flight: v.flight,
        weapons: f.weapons,
        quantum: v.quantumTravel,
      }, null, 1));
      res.destroy();
      process.exit(0);
    }
  });
});
setTimeout(() => { console.log('timeout: no frame'); process.exit(1); }, 6000);
