# StarBox v58 voice -> Alpha 83 rebase: Phase 1

Date: 2026-12-31. Scope: independent voice modules + build pipeline + tests only. No UI merge yet.

## 1. Working copy

- Full copy of `S\_work\a83src\StarBox-Source` -> `D:\sb83\star83` (340 MB, `cp -r`).
- Writes only under `D:\sb83\star83` and `D:\sb83\work`. `S\_work\star`, `S\_work\a83src`, `S\_signing`, `S\_toolchain` read-only.

### Copied from `S\_work\star` (new files, no official file overwritten)

Java (`android/java/com/scmfd/app/`):
AsrEngine, VoiceCommandController, VoiceCommandMatcher, VoiceCommandsData, PinyinData, WakeEngine,
WakeWords, WakeTokens, BridgeAssistantClient, VoiceprintEngine, VoiceprintStore (.java)
Java (`android/java/com/k2fsa/sherpa/onnx/`): SpeakerEmbeddingExtractor.java, SpeakerEmbeddingExtractorConfig.java
Assets: `android/assets/asr/**` (12 files, 82 MB: kws, smallctc, speaker, zipformer14m); `android/assets/manifest-test-public.pem`
untouched (cmp identical to official).
Third-party: `android/third_party/asr/**` (35 MB: kotlin-stdlib 1.7.22 x3, sherpa-onnx-classes.jar, README.txt,
jniLibs/arm64-v8a + armeabi-v7a: libonnxruntime.so, libsherpa-onnx-jni.so).
Other: `android/voice-commands.tsv`, `android/tools/RepackApk.java`,
`tools/gen-voice-commands.py`, `tools/gen-pinyin-data.py`, `tools/gen-wake-tokens.py`,
`tools/WakeWordsTest.java`, `tools/VoiceCommandMatcherTest.java` (paths already match layout, no edits needed).

### Skipped per instructions

CockpitView.java, MainActivity.java, app/server.js, tools/make-bridge-runtime.ps1, README.md,
tools/wheels/, app/voice-assistant/. Official `VoiceClient.java`, `VoicePending.java`, `VoiceState.java` left as-is.

## 2. Edits in working copy

- `android/AndroidManifest.xml`: versionCode 83 -> 84, versionName `17.0.6-Alpha1261231_3` -> `17.0.6-Alpha1261231_4`
  (everything else official: sensorLandscape, CAMERA/FGS/dataSync permissions, QrScanActivity, BridgeService).
- `android/java/com/scmfd/app/BuildInfo.java`: VERSION -> `17.0.6-Alpha1261231_4`, BUILD_DETAIL -> `"1231_4"`
  (satisfies build.ps1 baseVersion / BUILD_DETAIL checks).
- `android/tools/RepackApk.java` (our copy): `.so` entries now written STORED (was DEFLATED in v58) so
  `zipalign -p 4` page-aligns native libs; assets already STORED + forward-slash names.
- `android/build-voice.ps1` (new, pure ASCII, modified copy of official `build.ps1`):
  - javac classpath + d8 inputs: `libs/core-3.5.3.jar` + `third_party/asr/*.jar` (sherpa-onnx-classes + kotlin-stdlib).
  - aapt2 link `-A assets` gets `$BUILD\assets` = manifest-test-public.pem + assets/asr/** + locations.json;
    then RepackApk rewrites all `assets/` and `lib/` entries (STORED, forward slashes), base.apk otherwise kept.
  - d8 `-Xmx1024m`, `--min-api 24`, single dex.
  - signing: `-Keystore <path>` (or env SC_KEYSTORE), alias `starbox`, store/key password params default to the v58
    values already in the script (not repeated in this report), v1+v2+v3 on, v4 off, min-sdk 24; verifies with apksigner.
  - `-CompileOnly` and `-UnsignedOnly` kept; outputs `D:\sb83\work\out\StarBox.apk` + `StarBox-<version>.apk`.

## 3. Build command (exact)

Env: `SC_JDK=S\_toolchain\jdk\jdk-17`, `SC_SDK=S\_toolchain\sdk`, and `S\_toolchain\jdk\jdk-17\bin` prepended to PATH
(build.ps1 needs `javac.exe` on PATH for its Get-Command fallback). Git Bash:

```
export SC_JDK="$SW\\_toolchain\\jdk\\jdk-17"; export SC_SDK="$SW\\_toolchain\\sdk"; export JAVA_HOME="$SC_JDK"
export PATH="/c/.../_toolchain/jdk/jdk-17/bin:$PATH"   # SW = Windows path of S
powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'D:\sb83\star83\android\build-voice.ps1' \
    -WorkDir 'D:\sb83\work' -Keystore "$SW\\_signing\\starbox17-release.keystore"
```

- Compile-only: `... -CompileOnly` -> `Javac OK D:\sb83\work\build\5c4a...` (deprecation note only).
- Full build: ~44 s, `RepackApk: wrote packed.apk (121902326 bytes)`.
- Toolchain picked: build-tools 34.0.0 (no 36.0.0 installed), platform android-34, JDK 17.

## 4. Verification results

- APK: `D:\sb83\work\out\StarBox.apk` (copy `StarBox-17.0.6-Alpha1261231_4.apk`)
  - size 121,919,841 bytes (116.27 MB)
  - sha256 `6a2329a922e7834d4548a439fcb8c1232bb981508c39bcfc3136593f1d3a03ec`
- badging: `package: com.fuyoo.starbox versionCode='84' versionName='17.0.6-Alpha1261231_4'`, sdk 24 / target 34.
- assets: 12 `assets/asr/**` entries all Stored; `assets/locations.json`, `assets/manifest-test-public.pem` Stored.
- libs: `lib/arm64-v8a/{libonnxruntime.so,libsherpa-onnx-jni.so}`, `lib/armeabi-v7a/{...}` all Stored.
- `zipalign -c -p 4 StarBox.apk` exit 0.
- Signature (apksigner): v1 true (only shown with `--min-sdk-version 19`; default verify with minSdk 24 skips v1), v2 true,
  v3 true, v3.1 false, v4 false. Cert DN `CN=FUYOO StarBox, O=StarBox, C=CN`,
  SHA-256 `045a57a97eaac8368abbcfe774dd315046f6ea804501ad47cf238194a360d87c` = same cert as v58
  `S\StarBox-17.0.6-beta.apk` (upgrade path preserved).
- classes.dex (dexdump): all new classes present: AsrEngine, VoiceCommandController, VoiceCommandMatcher,
  VoiceCommandsData, PinyinData, WakeEngine, WakeWords, WakeTokens, BridgeAssistantClient, VoiceprintEngine,
  VoiceprintStore, com.k2fsa.sherpa.onnx.SpeakerEmbeddingExtractor(+Config), OnlineRecognizer, KeywordSpotter,
  OnlineStream, 40 sherpa-onnx classes, 291 zxing classes, 920 kotlin classes.

## 5. Unit tests (JDK 17)

```
cd D:\sb83\star83
"$JDK\bin\javac.exe" -encoding UTF-8 -d D:\sb83\work\test-classes ^
  android/java/com/scmfd/app/{VoiceCommandsData,PinyinData,VoiceCommandMatcher,WakeWords,WakeTokens}.java ^
  tools/{WakeWordsTest,VoiceCommandMatcherTest}.java
"$JDK\bin\java.exe" -cp D:\sb83\work\test-classes WakeWordsTest
"$JDK\bin\java.exe" -cp D:\sb83\work\test-classes VoiceCommandMatcherTest
```

Results: `WakeWordsTest pass=27 fail=0`; `VoiceCommandMatcherTest pass=57 fail=0` (`aliases checked: 213, bad: 0`).
Generator sanity: `python tools/gen-voice-commands.py` -> "80 commands, 213 aliases", output byte-identical to v58.
(`gen-pinyin-data.py` / `gen-wake-tokens.py` need pypinyin: pass `PYTHONPATH=S\_toolchain\py`; wake script also needs
`android/assets/asr/kws/tokens.txt` as argv[1]. Its `../../_toolchain/py` fallback does not resolve under D:\sb83.)

## 6. Phase 2 UI merge notes (no edits made)

Alpha 83 files: `CockpitView.java` 21,934 lines; `MainActivity.java` 2,419 lines (v58 was 14,371 / 1,927).

### CockpitView settings (Alpha 83)

- Tabs now **4**, horizontal, inside the top bar (was 6 vertical in v58):
  `settingsTab` L1158, `settingsScroll/settingsContentH` L1160, `setTabR = new float[4][4]` L1168;
  `setSettingsTab` L2789 clamps 0..3; `openSettingsPreview` L2809; `setSettings` L2761.
- `layoutSettingsContent()` L4187; tab geometry L4193-4200 (`tabW = (tabAvail - 3*tabGapH)/4`), top-bar band L10702
  (`TopBar.band(c, W, top, th, statusR[2], setTabR[0..3][2], wantedR[2])`; `TopBar.band` is variadic `float... slotRights`,
  TopBar.java L96). `settingsContentH = setCreditY + ...` L4328 (about page, unconditional).
- `drawSettingsPanel()` L10690 (called L8526): tab draw loop L10726-10743; tab0 lang L10750, tab1 theme L10763,
  tab2 sound L10820, tab3 about (tutorial/update/support/kofi/feedback). `SET_TABS` L10535, `SET_TAB_EN` L10536
  (4 entries), `drawSetTabIcon` L10550 (else-branch = about icon).
- Hits: `rebuildHits` settings block ~L7727-7767; `__settab:i` loop L7728 (`i < 4`), tab contents L7729/7734/7749/7758.
  Scroll/drag gate L15915 `if (settingsTab == 3 && max > 0f ...)`; `__setopen` L16633; `__settab:` parse L16640.
- v58 voice/recog tab additions to port from `S\_work\star\android\java\com\scmfd\app\CockpitView.java`:
  fields L809-845; `SET_TABS` 6 entries L7390 (insert 语音指令/识别设置 before 关于 -> about becomes tab 5);
  `setTabR[6][4]` L807, tab layout L3074; `setSettingsTab` clamp L2025; `layoutSettingsContent` L3068 with
  `layoutVoiceTab` L3178 / `layoutRecogTab` L3204 and per-tab `settingsContentH` L3173; hits `__vc:*` L5359-5405
  (+ `__settab` loop L5340); draw tab loop L7541, branches L7668/7670, `drawVoiceTab` L12269, `drawRecogTab` L11928;
  bubble/capsule draw L5965-5966, `drawWakeCapsule` L12845, `drawVoiceBubble` L12868; state setters L11463-11667
  (`setVoiceCmdPrefs`, `setWakeState`, `setWakePartial`, `onWakeCommand`, `onWakeIdle`, `setWakeError`, `isWakeAllowed`,
  `setVoiceCmdState`, `onVoiceCmdFinal`, `setRecogPrefs`, `setVpPrefs`), `doConfirmPending` L12215, `commitWakeCustom` L12429;
  pointer handling L10674-10788, `__setopen` warm-up L2032/11037; scroll gate L10736.
- `isWakeAllowed()` (v58 L11524) uses: settingsOpen/overlay/langOpen/themeOpen/custOpen/squadOpen/aiOpen/updateOpen,
  inputField, `ringOpen`, `boardActive(now())`, `shownMode` SHIP/PLAYER. In Alpha 83 all still exist EXCEPT v58's
  `vbActive`/`vbDown` (removed; official VerseCopilot voice ring is now `ringOpen` L639 / `voiceOpened` L6732 /
  `voiceMenu()` L6705). New Alpha 83 overlays not covered by v58 predicate: `mapOpen`, `vitalsOpen`, `notifSettings` -
  add them, and replace `vbActive || vbDown` with `ringOpen`.
- v58 also had `onAppPause` hook (v58 MainActivity onPause); Alpha 83 has `CockpitView.onAppPause()` L17439 already.

### MainActivity (Alpha 83)

- Fields: `view`/`client`/`prefs`/`main` L65-79; `prefs = getSharedPreferences("scmfd", ...)` L203 (same store as v58);
  device token in separate prefs `starbox_device_grant_v2` L297; `client.bind(host, savedToken); client.start();` ~L358-362;
  `appForeground` already exists (used L426, set in onResume/onPause/onStop).
- Lifecycle: onCreate L199, onResume L2323, onPause L2376 (already calls `view.onAppPause()`), onStop L2392,
  onDestroy L2400, onWindowFocusChanged L2266. v58 wake hooks to port: `wakeGateTask`, `main.post` in onResume,
  remove + `vc.setWakeAllowed(false); vc.cancel(); vc.release();` in onPause/onDestroy (v58 L1898-1925).
- Mic permission: Alpha 83 already has `REQ_RECORD_AUDIO = 71` L164, `canRecord()` L1016, `requestPermissions(...)` calls
  L1118/1125, `onRequestPermissionsResult` L1158 (only handles REQ_RECORD_AUDIO then calls `syncSquadAudio()`).
  v58 adds `REQ_MIC = 1740` + `micPendingKind` {1 PTT, 2 wake, 3 voiceprint enroll} and its own
  `onRequestPermissionsResult` L1482 -> CONFLICT, merge into one handler (don't add a second override).
- TelemetryClient API changed: Alpha 83 has getHost() L111, getToken() L112, isConnected() L113, `foreground(bool)` L116,
  `bind(host, token)` L125, `logout()` L143, `trigger(action, confirmMs, cb[, hold])` L337/344, `fetchActions` L404,
  `apiGet/apiPost` L424/425, static `pairing(host, operation, body)` L322. v58-only `setToken/setHost/setSession/testLink`
  no longer exist. Voice patches only need `client.getHost()/getToken()` (still valid) for
  `asstClient.setEndpoint(...)` / `vc.setAsstEndpoint(...)`.
- v58 MainActivity voice block to port: fields L119-147; onCreate init after `view.setSquadVoiceAlerts(...)` (L268-327;
  anchors `setSquadVoiceAlerts`, `setKeySoundSource`, `setCustomSoundName`, `setVoicePending`, `VoiceClient.pendingFromJson`
  all exist in Alpha 83); listener callbacks L1426-1760 (`onVoiceCmd*`, `onWakeSettingChanged`, `onRecogSourceChanged`,
  `onAsst*`, `onHotSettingChanged`, `onVp*`, `updateBridgePrompt`, `refreshVpStatus`). `updateBridgePrompt` is v58-only.
- `CockpitView.Listener` (Alpha 83 L58-): has official voice-ring callbacks (`onVoiceSet/Toggle/Preset/Ai/Test/Restart/
  Autoland/StatusReport/PendingChanged`) but none of the v58 callbacks (`onVoiceCmdSettingChanged/Start/Stop/Cancel/Reload/
  Warm/ModelChanged`, `onWakeSettingChanged`, `onRecogSourceChanged`, `onAsst*`, `onHotSettingChanged`, `onVp*`) - add them
  as default methods exactly like v58 L125-147; no name clash with official callbacks.
- Our copied modules do not reference MainActivity/CockpitView at all (VoiceCommandController is driven via its own
  Listener), so phase 2 is limited to the v58 UI diffs above.
