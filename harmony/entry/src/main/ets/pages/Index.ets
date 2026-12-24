import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';

const TAG: string = 'StarBox';

/**
 * 注入到网页引擎的原生桥接对象。
 * 目前用于在系统浏览器中打开更新下载链接（鸿蒙版采用自行下载分发）。
 */
class StarBoxBridge {
  private ctx: common.UIAbilityContext;

  constructor(ctx: common.UIAbilityContext) {
    this.ctx = ctx;
  }

  openExternal(url: string): void {
    if (!url) {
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
      // 离线内置与 Android / Web v17.0.5 完全一致的驾驶舱引擎（Canvas 虚拟画布 1500×900）
      Web({ src: $rawfile('www/index.html'), controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .databaseAccess(true)
        .fileAccess(true)
        .onlineImageAccess(true)
        .mixedMode(MixedMode.All)
        .zoomAccess(false)
        .overviewModeAccess(false)
        .multiWindowAccess(false)
        .backgroundColor('#040A10')
        .width('100%')
        .height('100%')
        .onControllerAttached(() => {
          try {
            this.controller.registerJavaScriptProxy(this.bridge, 'StarBoxNative', ['openExternal']);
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