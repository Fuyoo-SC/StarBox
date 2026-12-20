// Quick probe: connect to the running game's Telemetry API and print one frame.
const path = require('path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');

const PROTO_DIR = path.join(__dirname, '..', 'proto');
const PASSPHRASE = require('./game-auth').requirePassphrase(process.argv[2]);
const HOST = process.env.SC_TELEMETRY_HOST || '127.0.0.1:2942';

const packageDef = protoLoader.loadSync('sc/game/telemetry/v1/api.proto', {
  includeDirs: [PROTO_DIR],
  keepCase: false,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
});
const proto = grpc.loadPackageDefinition(packageDef);
const Client = proto.sc.game.telemetry.v1.GameTelemetryService;

const client = new Client(HOST, grpc.credentials.createInsecure());
const meta = new grpc.Metadata();
meta.set('authorization', 'Bearer ' + PASSPHRASE);

const deadline = setTimeout(() => { console.error('TIMEOUT waiting for frame'); process.exit(2); }, 10000);
const call = client.telemetryStream({}, meta);

call.on('metadata', (m) => console.log('metadata:', JSON.stringify(m.getMap())));
let n = 0;
call.on('data', (frame) => {
  n++;
  if (n === 1) console.log('FIRST FRAME:\n' + JSON.stringify(frame, null, 1).slice(0, 6000));
  if (n >= 3) { console.log('got', n, 'frames, seq', frame.header && frame.header.sequence); clearTimeout(deadline); call.cancel(); process.exit(0); }
});
call.on('error', (err) => { console.error('STREAM ERROR', err.code, err.details || err.message); clearTimeout(deadline); process.exit(1); });
call.on('status', (s) => console.log('status', s.code, s.details));