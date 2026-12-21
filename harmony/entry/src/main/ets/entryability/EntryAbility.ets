import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { BusinessError } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';

const TAG: string = 'StarBox';

export default class EntryAbility extends UIAbility {
  onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    hilog.info(0x0000, TAG, 'StarBox HarmonyOS entry created');
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/Index', (err: BusinessError) => {
      if (err && err.code) {
        hilog.error(0x0000, TAG, 'loadContent failed: %{public}s', JSON.stringify(err));
        return;
      }
      try {
        const win: window.Window = windowStage.getMainWindowSync();
        // 沉浸式：全屏布局、隐藏状态栏与导航条、驾驶时保持亮屏
        win.setWindowLayoutFullScreen(true).catch((e: BusinessError) => {
          hilog.warn(0x0000, TAG, 'fullscreen failed: %{public}s', JSON.stringify(e));
        });
        win.setWindowSystemBarEnable([]).catch((e: BusinessError) => {
          hilog.warn(0x0000, TAG, 'system bar failed: %{public}s', JSON.stringify(e));
        });
        win.setWindowKeepScreenOn(true).catch((e: BusinessError) => {
          hilog.warn(0x0000, TAG, 'keep screen on failed: %{public}s', JSON.stringify(e));
        });
      } catch (e) {
        hilog.warn(0x0000, TAG, 'window setup failed: %{public}s', JSON.stringify(e));
      }
    });
  }
}