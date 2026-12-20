// List triggerable game actions exposed by the running game.
const path = require('path');
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const PROTO_DIR = path.join(__dirname, '..', 'proto');
const PASSPHRASE = require('./game-auth').requirePassphrase(process.argv[2]);
const packageDef = protoLoader.loadSync('sc/game/telemetry/v1/api.proto', { includeDirs: [PROTO_DIR], keepCase: false, longs: String, enums: String, defaults: true, oneofs: true });
const proto = grpc.loadPackageDefinition(packageDef).sc.game.telemetry.v1.GameTelemetryService;
const client = new proto('127.0.0.1:2942', grpc.credentials.createInsecure());
const meta = new grpc.Metadata(); meta.set('authorization', 'Bearer ' + PASSPHRASE);
client.listTriggerableActions({}, meta, { deadline: Date.now() + 8000 }, (err, res) => {
  if (err) { console.error('ERR', err.code, err.details || err.message); process.exit(1); }
  const list = (res.actions || []).map(a => `${a.category}\t${a.actionName}${a.holdable ? '\t(hold)' : ''}`);
  console.log('count', list.length); console.log(list.join('\n'));
});