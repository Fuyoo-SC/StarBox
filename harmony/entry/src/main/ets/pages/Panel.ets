import { batteryInfo } from '@kit.BasicServicesKit';

// The reserved origin gives the embedded document and locations.json a common origin.
// Every local request is answered here, including failures. Never resolve it via DNS.
const SITE: string = 'http://starbox.harmony.invalid/';
export const PANEL_ENTRY: string = SITE + 'index.html';

interface BatteryReading {
  percent: number;
  charging: boolean;
}

export function readLocalBattery(): string {
  try {
    if (!batteryInfo.isBatteryPresent) {
      return '';
    }
    const percent = batteryInfo.batterySOC;
    const state = batteryInfo.chargingStatus;
    if (!Number.isInteger(percent) || percent < 0 || percent > 100 ||
      (state !== batteryInfo.BatteryChargeState.ENABLE &&
        state !== batteryInfo.BatteryChargeState.DISABLE &&
        state !== batteryInfo.BatteryChargeState.FULL)) {
      return '';
    }
    const reading: BatteryReading = {
      percent: percent,
      charging: percent < 100 && state === batteryInfo.BatteryChargeState.ENABLE
    };
    return JSON.stringify(reading);
  } catch {
    return '';
  }
}

// Keep names literal so the build can verify each rawfile against the signed manifest.
function asset(name: string): Resource | null {
  switch (name) {
    case 'index.html': return $rawfile('www/index.html');
    case 'style.css': return $rawfile('www/style.css');
        case 'fleet.css': return $rawfile('www/fleet.css');
        case 'theme-picker.css': return $rawfile('www/theme-picker.css');
        case 'lang.js': return $rawfile('www/lang.js');
    case 'atlas.js': return $rawfile('www/atlas.js');
    case 'fleet.js': return $rawfile('www/fleet.js');
        case 'cockpit.js': return $rawfile('www/cockpit.js');
        case 'theme-picker.js': return $rawfile('www/theme-picker.js');
    case 'cockpit-data.js': return $rawfile('www/cockpit-data.js');
    case 'bridge-client.js': return $rawfile('www/bridge-client.js');
    case 'release-client.js': return $rawfile('www/release-client.js');
    case 'locations.json': return $rawfile('www/locations.json');
    case 'sw.js': return $rawfile('www/sw.js');
    case 'manifest.webmanifest': return $rawfile('www/manifest.webmanifest');
    case 'web-manifest.json': return $rawfile('www/web-manifest.json');
    case 'web-manifest.json.sig': return $rawfile('www/web-manifest.json.sig');
    case 'icons/favicon.ico': return $rawfile('www/icons/favicon.ico');
    case 'icons/icon.svg': return $rawfile('www/icons/icon.svg');
    case 'icons/icon-192.png': return $rawfile('www/icons/icon-192.png');
    case 'icons/icon-512.png': return $rawfile('www/icons/icon-512.png');
    case 'icons/title-mark.png': return $rawfile('www/icons/title-mark.png');
    case 'icons/apple-touch-icon.png': return $rawfile('www/icons/apple-touch-icon.png');
    default: return null;
  }
}

function mediaType(name: string): string {
  switch (name.substring(name.lastIndexOf('.') + 1)) {
    case 'html': return 'text/html';
    case 'css': return 'text/css';
    case 'js': return 'text/javascript';
    case 'json': return 'application/json';
    case 'webmanifest': return 'application/manifest+json';
    case 'ico': return 'image/x-icon';
    case 'svg': return 'image/svg+xml';
    case 'png': return 'image/png';
    default: return 'text/plain';
  }
}

function response(name: string, data: Resource | null): WebResourceResponse {
  const reply = new WebResourceResponse();
  const headers: Header[] = [
    { headerKey: 'Cache-Control', headerValue: 'no-store' },
    { headerKey: 'X-Content-Type-Options', headerValue: 'nosniff' },
    { headerKey: 'Referrer-Policy', headerValue: 'no-referrer' }
  ];
  if (name === 'index.html') {
    headers.push({
      headerKey: 'Content-Security-Policy',
      headerValue: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' http: https:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
    });
  }
  reply.setResponseHeader(headers);
  reply.setResponseEncoding('utf-8');
  if (data === null) {
    reply.setResponseData('Not Found');
    reply.setResponseMimeType('text/plain');
    reply.setResponseCode(404);
    reply.setReasonMessage('Not Found');
  } else {
    reply.setResponseData(data);
    reply.setResponseMimeType(mediaType(name));
    reply.setResponseCode(200);
    reply.setReasonMessage('OK');
  }
  return reply;
}

function bridgeRequest(url: string, method: string): boolean {
  if (method !== 'GET' && method !== 'POST' && method !== 'OPTIONS') {
    return false;
  }
  const parts = /^https?:\/\/([0-9.]+)(?::([0-9]{1,5}))?(\/[^?#]*)(?:\?[^#]*)?$/.exec(url);
  if (!parts || (parts[2] && (Number(parts[2]) === 0 || Number(parts[2]) > 65535))) {
    return false;
  }
  const address = parts[1].split('.');
  if (address.length !== 4 || address.some((s: string) => !/^(0|[1-9][0-9]{0,2})$/.test(s) || Number(s) > 255)) {
    return false;
  }
  const lan = parts[1] === '127.0.0.1' || address[0] === '10' ||
    (address[0] === '192' && address[1] === '168') ||
    (address[0] === '172' && Number(address[1]) >= 16 && Number(address[1]) <= 31);
  const route = parts[3];
  return lan && (route === '/events' || /^\/api\/[a-zA-Z0-9_-]+(\/[a-zA-Z0-9_-]+)*$/.test(route)) &&
    !/^\/api\/squad\/(internal|peer|remote)(\/|$)/.test(route) &&
    !/[?&](token|pass|code|secret|auth|deviceToken)=/i.test(url);
}

export function panelRequest(request: WebResourceRequest): WebResourceResponse | null {
  const url = request.getRequestUrl();
  const method = request.getRequestMethod();
  if (request.isMainFrame() && url !== PANEL_ENTRY) {
    return response('', null);
  }
  if (url.startsWith(SITE)) {
    const name = url.substring(SITE.length).split('?')[0];
    return response(name, method === 'GET' ? asset(name) : null);
  }
  // Only an explicit LAN bridge API request can reach the network.
  return bridgeRequest(url, method) ? null : response('', null);
}
