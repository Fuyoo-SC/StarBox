import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { PANEL_ENTRY, panelRequest, readLocalBattery } from './Panel';

const TAG: string = 'StarBox';

// Only user-facing destinations referenced by the bundled cockpit may leave ArkWeb.
const PUBLIC_LINKS: string[] = [
  'https://docs.qq.com/form/page/DWExXTFZoYUdOWVNQ',
  'https://ifdian.net/a/StarBoxSC/plan',
  'https://ko-fi.com/fuyoosc',
  'https://github.com/fuchunqing/VerseCopilot',
  'https://github.com/NoctiluxM5/MERIDIAN'
];

class StarBoxBridge {
  private ctx: common.UIAbilityContext;

  constructor(ctx: common.UIAbilityContext) {
    this.ctx = ctx;
  }

  localBattery(): string {
    return readLocalBattery();
  }

  openExternal(url: string): void {
    if (!PUBLIC_LINKS.includes(url) &&
      !/^https:\/\/github\.com\/Fuyoo-SC\/StarBox\/releases\/tag\/v[0-9]+\.[0-9]+\.[0-9]+(-?(Alpha|Beta|RC)[0-9]+(_[0-9]+)?)?$/.test(url)) {
      return;
    }
    try {
      this.ctx.openLink(url, { appLinkingOnly: false }).catch((err: BusinessError) => {
        hilog.error(0x0000, TAG, 'openLink failed: %{public}s', JSON.stringify(err));
      });
    } catch (e) {
      hilog.error(0x0000, TAG, 'openLink exception: %{public}s', JSON.stringify(e));
    }
  }
}

@Entry
@Component
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController();
  private bridge: StarBoxBridge = new StarBoxBridge(getContext(this) as common.UIAbilityContext);

  build() {
    Column() {
      // The packaged Web tree is verified by sync.py before the HAP build.
      Web({ src: PANEL_ENTRY, controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .fileAccess(false)
        .mixedMode(MixedMode.None)
        .onLoadIntercept((event) => {
          if (!event) {
            return true;
          }
          return event.data.isMainFrame() && event.data.getRequestUrl() !== PANEL_ENTRY;
        })
        .onInterceptRequest((event) => {
          if (!event) {
            return new WebResourceResponse();
          }
          return panelRequest(event.request);
        })
        .zoomAccess(false)
        .overviewModeAccess(false)
        .multiWindowAccess(false)
        .backgroundColor('#040A10')
        .width('100%')
        .height('100%')
        .onControllerAttached(() => {
          try {
            this.controller.registerJavaScriptProxy(this.bridge, 'StarBoxNative', ['openExternal', 'localBattery']);
          } catch (e) {
            hilog.warn(0x0000, TAG, 'registerJavaScriptProxy failed: %{public}s', JSON.stringify(e));
          }
        })
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#040A10')
  }
}
