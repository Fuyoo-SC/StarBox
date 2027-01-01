# StarBox v58 voice -> Alpha 83 rebase: Phase 2 (voice UI + MainActivity)

Date: 2026-12-31. Scope: 6-tab settings UI (语音指令 / 识别设置), wake gate + capsule, MainActivity voice
controller/callbacks/auth/permission/audio arbitration. Only `D:\sb83\star83` and `D:\sb83\work` edited.

## 1. Files changed (vs official Alpha 83, 3 files)

- `android/java/com/scmfd/app/CockpitView.java` (+1410 / -18 lines, 21,934 -> 23,326)
  - `Listener`: added all v58 default callbacks (`onVoiceCmd*`, `onWakeSettingChanged`,
    `onRecogSourceChanged`, `onAsst*`, `onHotSettingChanged`, `onVp*`) as default methods.
  - Fields: `setTabR[4][4]` -> `[6][4]`; copied v58 `vc* / rs* / wake* / asst* / vp*` fields
    (same names, `VP_READ_TEXT`, `vpEnrollPass`, `vpHeld`, ...).
  - Tabs: `SET_TABS` / `SET_TAB_EN` -> 6 entries (`语言/配色/声音与反馈/语音指令/识别设置/关于星盒`);
    top-bar layout loop 6 (gap 8, `tabW=(tabAvail-5*gap)/6`); `TopBar.band` extended with
    `setTabR[4][2], setTabR[5][2]`; `drawSetTabIcon` idx 3 (mic) / 4 (sliders), else = about (idx 5);
    `setSettingsTab` clamps 0..5 + `onVoiceCmdWarm` (tab 3/4) / `onVpRefresh` (tab 4); `__setopen` warm-up.
  - `layoutSettingsContent`: per-tab `settingsContentH` (vcContentH / recogContentH / aboutH), added
    `layoutVoiceTab()` + `layoutRecogTab()` verbatim from v58 (adapted to Alpha83 `setContentR`).
  - `rebuildHits`: `__settab:i` loop 6; v58 `__vc:*` hit blocks for tab 3 (voice) and tab 4 (recog),
    scroll offset `-settingsScroll`; about keeps `__tutorial`/update/support/kofi; `__setfeedback`
    only when `settingsTab != 4`.
  - `drawSettingsPanel`: tab loop 6; branches tab 3 `drawVoiceTab`, tab 4 `drawRecogTab`; footer
    (Q群 + 反馈键) wrapped in `if (settingsTab != 4)`.
  - `fire()`: dispatches `__vc:r:*` -> `fireRecogTab`, `__vc:*` -> `fireVoiceTab`.
  - Inputs: `setInputText`/`commitInput` handle `vc_text`, `vc_wake_text`, `vc_hot_text`,
    `asst_url`, `asst_model`, `asst_key`; `inputCarrierRectPx` returns scrolled rects so the alpha83
    IME carrier parks over our fields; `setSettingsOpen(false)` cancels voice session and closes/
    commits our fields.
  - `onSettingsTouch`: PTT (`__vc:ptt`) hold / tap-cancel, voiceprint hold (`__vc:r:vp:hold`),
    MOVE cancel-out + scroll gate `(settingsTab == 3 || 4 || 5) && max > 0`; CANCEL and
    `cancelSettingsGesture`/`onAppPause` cancel held PTT/enroll.
  - v58 public setters/state ported as-is: `setVoiceCmdPrefs/Model`, `setVoiceWakePrefs`, `setWakeState`,
    `setWakePartial`, `onWakeCommand`, `onWakeIdle`, `setWakeError`, `setVoiceCmdState/Partial/Error`,
    `onVoiceCmdFinal`, `setRecogPrefs`, `setHotPrefs`, `setAssistantStatus/Note`, `setVpPrefs/Status`,
    `setVpEnrollState`, `onVpEnrollResult`, `onVpRejected`, `onAsrNote` + `isWakeAllowed()`,
    `handleVoiceText/executeVoiceAction/doConfirmPending`, `tickVoiceConfirm` (hooked into draw loop).
  - `isWakeAllowed()` adapted: excludes settings/overlay/lang/theme/cust/squad/ai/update + new Alpha83
    overlays `mapOpen, vitalsOpen, glogOpen, notifSettings, macroPageOpen, mineralPadOpen, tutActive,
    auecPadOpen, installState, colorPicker.isOpen(), themeDragging, dragging, vitalsDrag`, plus
    `inputField`, `ringOpen` (replaces removed v58 `vbActive/vbDown`), `boardActive(now())`;
    only `shownMode == MODE_SHIP || MODE_PLAYER`.
  - `drawWakeCapsule` ported (same geometry `logoCx/midB`, 280x28) and drawn in `drawFrame` before the
    ring menu when cockpit steady-state (no full-screen overlay/tutorial/boarding/installer/star bar page).
- `android/java/com/scmfd/app/MainActivity.java` (+451 / -1 lines, 2,419 -> 2,869)
  - Fields: `REQ_MIC=1740`, `micPendingKind` (1 PTT / 2 wake / 3 voiceprint), `vc*`, `asstClient`,
    `wakeGateTask` (250ms) + `lastAsstEndpoint`.
  - `wakeGateTask`: syncs `asstClient.setEndpoint` / `vc.setAsstEndpoint` from
    `client.getHost()/getToken()` every tick; gate = `vcWake && view.isWakeAllowed() &&
    hasWindowFocus() && !view.pttHeld() && audioClaimRoom.isEmpty()`; on token change posts
    `onAsstRefresh()+refreshVpStatus()` after 900 ms.
  - `onCreate`: v58 init block (prefs `vc_*`, `VoiceCommandController` listener, wake config, recog
    prefs) after `view.setSquadVoiceAlerts(...)`; initial endpoint sync + 900 ms status refresh after
    `client.start()`. `asstClient` uses the updated `BridgeAssistantClient` for asst calls.
  - Listener overrides: full v58 block (onVoiceCmd*, onWakeSettingChanged, onRecogSourceChanged,
    onAsstRefresh/Install/Uninstall/ModelSelect/DownloadModel/Config/Test, onHotSettingChanged,
    onVpSettingChanged/EnrollReset/Start/Stop/Delete/Refresh) + `bg()`, `updateBridgePrompt()`,
    `applyAsstStatus()`, `refreshVpStatus()`; `onVoiceCmdStart` additionally refuses while official
    squad PTT/phone audio holds the mic (`view.pttHeld() || !audioClaimRoom.isEmpty()`).
  - Permissions: single `onRequestPermissionsResult` now handles both `REQ_MIC` (v58 logic) and
    existing `REQ_RECORD_AUDIO` (official squad flow, `syncSquadAudio()`), no extra dialog.
  - Lifecycle: `onResume` posts `wakeGateTask`; `onPause`/`onStop` remove it + `vc.setWakeAllowed(false);
    vc.cancel()`; `onWindowFocusChanged(false)` also drops wake/cancels; `onDestroy` removes task +
    `vc.release()`. Existing official pairing/BridgeService/update/notification/SquadAudio/voice ring
    untouched.
- `android/java/com/scmfd/app/BridgeAssistantClient.java`: request headers now send
  `Authorization: Bearer <token>` + `X-Device-Token` + legacy `X-MFD-Token`.

No changes to manifest/BuildInfo/build-voice.ps1/assets/third_party/tools from Phase 1. New "Star-80 PC
model" option NOT added (kept local/bridge sources as v58).

## 2. Build

Same env as Phase 1 (JDK 17 + SDK platform 34 / build-tools 34.0.0, `SC_JDK/SC_SDK/JAVA_HOME`, JDK bin
on PATH). Command:

```
powershell -NoProfile -ExecutionPolicy Bypass -File 'D:\sb83\star83\android\build-voice.ps1' `
    -WorkDir 'D:\sb83\work' -Keystore "$SW\_signing\starbox17-release.keystore"
```

- Compile: only deprecation note (`Some input files use or override a deprecated API`), no errors.
- Output: `D:\sb83\work\out\StarBox.apk` (copy `StarBox-17.0.6-Alpha1261231_4.apk`)
  - size 121,948,513 bytes (116.3 MB)
  - sha256 `1171286e12ab6038a1d85b325c3c0f32fa7a9e58c99b3212c71f0fa1f89a75ac`
- badging: `com.fuyoo.starbox versionCode='84' versionName='17.0.6-Alpha1261231_4'`, minSdk 24 target 34.
- `zipalign -c -p 4` OK; signature v2/v3 true, v1 skipped under minSdk 24 (as Phase 1), v3.1/v4 false;
  cert DN `CN=FUYOO StarBox, O=StarBox, C=CN`, SHA-256
  `045a57a97eaac8368abbcfe774dd315046f6ea804501ad47cf238194a360d87c` (same as v58).
- APK contents: 12 `assets/asr/**` files, `assets/locations.json`, `assets/manifest-test-public.pem`,
  4 `.so` libs (arm64-v8a + armeabi-v7a, onnxruntime + sherpa-onnx-jni). dex contains our classes
  (CockpitView, MainActivity, VoiceCommandController, WakeEngine, AsrEngine, BridgeAssistantClient,
  VoiceprintEngine/Store, ...) and official new classes (TopBar, StarMap, StarAtlas, PageGesture,
  GameLogPanel, SquadConsole, SquadAudio, QrScanActivity, BridgeService, UpdateChecker, ShipHologram,
  ManualControl, NotificationHelper, InstallJournal, RadioMixer, StarDialog, ...).

## 3. Tests / static checks

- `WakeWordsTest`: pass=27 fail=0; `VoiceCommandMatcherTest`: pass=57 fail=0 (aliases 213, bad 0).
- All v58 `__vc:*` hit keys have a handler (fireVoiceTab / fireRecogTab / onSettingsTouch hold keys).
- No leftovers of removed alpha83/v58 symbols (`vbActive/vbDown`, `client.setToken/setHost/setSession`).
- No AVD/emulator in toolchain (`sdk/emulator` absent, `~/.android/avd` empty) -> no runtime smoke test.

## 4. Known runtime risks / TODOs

- **Not run on device**: UI layout of 6 top-bar tabs at min virtual width 1500 is tight (~122px/tab,
  labels auto-shrink to 12px; fine at typical 16:9 widths) and new tab pages/IME carrier need a visual
  pass. Voice flows (PTT/wake/enroll/asst bridge) need real-device/emulator testing.
- **Bridge `/api/assistant/*` auth**: client now sends Bearer device token (plus X-Device-Token /
  X-MFD-Token); server-side acceptance not verified here. Endpoint sync only runs while foreground
  (250ms gate) and after pairing token change; if bridge requires a different header, adjust
  `BridgeAssistantClient.request`.
- **Audio arbitration**: wake is off when settings/squad/map/etc. open, window unfocused, squad PTT held
  or phone squad-audio lease active (`audioClaimRoom`), and stops on pause/stop. Our PTT refuses while
  squad holds the mic. Voiceprint enrollment hold is not additionally gated on squad `audioClaimRoom`
  (short, rare) and wake mic may briefly overlap official TTS playback (no shared audio focus).
- **Star-80 PC model (not added)**: integration points are `layoutRecogTab()` section 4 (pc model
  chips array `asstModels`), `fireRecogTab("__vc:r:pcmodel:...")`, `onAsstModelSelect` /
  `sendAsstConfig` in MainActivity, plus `asstClient.downloadModel`.
- **Official text**: tutorial step for 设置 still lists 4 tabs (unchanged official copy); new voice UI
  strings are Chinese only (same as v58, not added to Lang translations / OCR).
- **Update protection**: official UpdateChecker/installing flow untouched; future official Alpha builds
  with higher versionCode will still prompt/install, so the pending update-protection patch is still
  needed. Version stays 84 / `17.0.6-Alpha1261231_4`.
- `onRequestPermissionsResult` is now a single merged handler; squad mic flow re-verified only by code
  review (`REQ_RECORD_AUDIO` branch unchanged, `syncSquadAudio()` still called).
