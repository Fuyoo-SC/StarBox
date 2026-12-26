# VerseCopilot v0.2.2（win64 Lite）与星盒内置 v0.2.1 对比报告

> 生成时间：2026-12-25  
> 对比对象：`D:\下载\VerseCopilot-v0.2.2-win64.zip` ↔ `D:\StarCitizen\StarBox_17\voice\engine`（星盒当前内置 0.2.1）  
> 基线：`voice/engine` 与 `desktop/StarBoxBridge/runtime.zip` 内 41 个引擎文件 SHA-256 逐一一致，且与 2026-12-25 00:45 重建的 `StarBoxBridge.exe` 对应；本报告只做对比，未改动星盒任何文件。

---

## 1. 结论摘要

1. **0.2.2 是上游 VerseCopilot v0.2.1 的小版本增量**，自研代码只动了 3 个模块：`core/fast_alerts.py`（主要）、`core/bridge.py`（仅接入飞行日志）、`main.py`（版本号 + 默认配置），并新增 1 个模块 `core/flight_recorder.py`；其余 core 模块（actions / ai_brain / sfx / telemetry / ship_specs / starbox 集成等）与上游 v0.2.1 字节码完全一致。
2. **星盒内置 0.2.1 不是原版 0.2.1**：是在上游 v0.2.1 上打了 7 个文件的本地补丁（去掉按键模拟、星盒语音设置 API、持续告警 `sustained()`、登舰事件、地面载具识别等）。**0.2.2 不包含任何一项星盒本地补丁**，整体覆盖会直接回退这些能力，并重新带回 SendInput 模拟按键（与星盒硬约束冲突）。
3. 0.2.2 真正新增、星盒目前没有的能力：
   - 8 项阈值告警各自独立的提醒频率（新增 `_interval_cd` / `emit_threshold` / `_once_fired`，配置键 `*_low_interval_s`、`*_crit_interval_s`）；
   - 驾驶员阵亡静默（`actor_dead` / `hp<=0` 停播体征，复活后恢复）；
   - 饱食 / 水分 ETA 提醒收紧（预测窗口 20s/0.3% → 60s/1.5%，ETA 上限 900s → 600s，且当前值 ≤ max(40%, 阈值+15%) 才提醒）；
   - 本地飞行黑匣子 `logs/flight_YYYYMMDD.jsonl`（量子跃迁、受击/护盾、船体、体征事件，默认开启、无配置开关）；
   - 预置 `sounds/rwr_lock.wav`、`sounds/rwr_missile.wav`（0.2.1 代码已引用这两个音效但包内缺文件，靠运行时合成）；
   - VerseCopilot 自带 Web UI 的 8 个「提醒频率」下拉框 + 水分/饥饿阈值滑块（**该 UI 不在星盒内**，星盒用自己的 App/桥接界面）。
4. **更新公告里有 2 项不是真正的代码增量**：经字节码比对，0.2.2 的「双模式辅助降落」逻辑与上游 v0.2.1 完全一致；「清空播报」按钮在上游 v0.2.1 的 UI 与 JS 中已存在。
5. 若要吸收 0.2.2，正确做法是**按功能逐项移植到星盒现有 0.2.1 引擎**（而不是替换文件），并处理两套配置键命名冲突（见 §6.3）。

---

## 2. 压缩包解析结果

### 2.1 压缩包内容（8 个文件）

| 文件 | 大小 (bytes) |
|---|---:|
| `VerseCopilot.exe` | 121,798,460 |
| `更新公告_v0.2.2.md` | 6,539 |
| `README_FIRST.txt` | 1,497 |
| `LICENSE` | 1,082 |
| `LICENSE-AUDIO.txt` | 686 |
| `LICENSE-STARBOX.txt` | 1,636 |
| `LICENSE-PROTO.txt` | 10,438 |
| `NOTICE-PROTO.txt` | 918 |

- 压缩包 SHA-256：`623840913D5E3421670B5EF50D8282623DCCAC2B296F581DE3BA2722B7CCF0C4`
- `VerseCopilot.exe` SHA-256：`D52A6702FD7B33AE497E1C0017398857C2F421C5FF7EEFF20C98165BAE4475EF`
- 这是 **Lite 精简版**：公告与 README 说明只含在线语音 / 系统回退；北辰 1978 V2、低电音 V2 离线语音引擎只在 `Full` 包里。
- exe 为 PyInstaller onefile，**未签名（NotSigned）**，无版本资源信息（FileVersion/ProductName 为空），版本只能从内部 `ui/index.html`（`v0.2.2`）和 `main.py`（`APP_VERSION='0.2.2'`）确认。

### 2.2 exe 内部归档（PyInstaller）

| 项目 | 结果 |
|---|---|
| 字节码 Python 版本 | 3.12（PyInstaller cookie `pyvers=312`，pyc magic `cb0d0d0a`，内嵌 `python312.dll` 6.9 MB） |
| CArchive 条目 | 357 个（类型 m×5、s×6、b×344、o×1、z×1），主脚本 `main` |
| PYZ 模块 | 1,475 条（可解出 1,468 个模块，另 7 个为命名空间包） |
| 自研模块 | `core`、`core.actions`、`core.ai_brain`、`core.beichen`、`core.bridge`、`core.custom_voices`、`core.fast_alerts`、**`core.flight_recorder`（新）**、`core.integrations.*`（含 `starbox.*`）、`core.mobile_bridge`、`core.quantum_db`、`core.sfx`、`core.ship_specs`、`core.softvoice`、`core.telemetry`、`core.titan`、`proto.sc.*` |
| 主要第三方 | numpy 2.5.5、onnxruntime、ctranslate2 4.9.4、faster_whisper 1.2.1、av、edge_tts 7.4.2、httpx2 2.18.1、aiohttp、grpc、pywebview、sounddevice 0.5.6、tqdm 4.70.2 等 |
| 静态资源 | `ui/app.js`、`ui/index.html`、`ui/styles.css`、`ui/mobile/index.html`、`ui/mobile/starbox/*`、`sounds/gpws.*`、`sounds/touchdown.mp3`、**`sounds/rwr_lock.wav`、`sounds/rwr_missile.wav`** |

> 0.2.2 的 PYZ 里仍包含 `core.integrations.starbox.*`，内容与上游 v0.2.1 完全相同——即星盒早期贡献给上游的版本，**落后于**星盒 17.0.5 本地版本。

### 2.3 exe 内静态资源相对上游 v0.2.1 的差异

| 文件 | 差异 |
|---|---|
| `ui/index.html` | +97 −1 行：版本号改 v0.2.2；6 个原阈值 + 新增水分/饥饿共 8 个告警卡片各加「提醒频率」下拉框（0/10/20/30/60/−1）；新增「水分低提醒阈值」「饥饿度低提醒阈值」滑块（5%–60%）；诱饵下拉默认「仅提醒一次（消耗时再报）」 |
| `ui/app.js` | +28 −1 行：读写上述 8 个 `*_interval_s` 键、`thirst_low_pct`、`hunger_low_pct`，加入控件白名单与英文词条 |
| `ui/styles.css` | +17 行：`.slider-freq-row` / `.slider-freq-select` |
| `ui/mobile/index.html` | 归一化行尾后与 v0.2.1 完全一致 |
| `ui/mobile/starbox/*` | 与 v0.2.1 完全一致 |
| `sounds/` | 新增 `rwr_lock.wav`（42,372 B）、`rwr_missile.wav`（49,420 B） |

---

## 3. 对比基线：星盒内置 0.2.1 的本地补丁

上游仓库（`github.com/fuchunqing/VerseCopilot`）目前只有到 `v0.2.1`（8487766）的标签，没有 0.2.2 源码。星盒 `voice/engine` 与上游 v0.2.1 的归一化差异：

| 文件 | 本地补丁规模（相对上游 v0.2.1） | 主要作用 |
|---|---:|---|
| `core/actions.py` | +2 −144 | 删除 `_Input/_InputData/_Keyboard/_send_chord/parse_hotkey` 等按键模拟，只保留官方动作 |
| `core/ai_brain.py` | +5 −21 | 删除配电/自动降落等需模拟按键的指令映射，提示词去掉相关示例 |
| `core/bridge.py` | +444 −41 | 星盒语音设置/AI 大脑/音色目录等 15 个接口；`_retry_gear` 重试窗口；全局 5 秒告警节流；登舰事件不节流 |
| `core/fast_alerts.py` | +274 −44 | `sustained()/clear_sustained()` 持续告警按 `*_alert_interval_s` 控频；`BOARDING_EVENT_CODES`、`spoken_ship_name`、登舰/入座船名播报、`last_emitted`；护盾恢复窗口；水分/饥饿阈值 25；`SpeechQueue` 的 `event` 模式 |
| `core/ship_specs.py` | +32 −19 | 地面载具白名单正则（排除 ATLS/ATLAS/HM6），`is_ground_vehicle(..., ship_class=...)` |
| `core/telemetry.py` | +14 −1 | 增加 `ship_class`、`vehicle_type`、`weapons_powered`、`coolers_on`、`sensors_on`、`shield_generators_on`、`shield_emitters_on` |
| `core/integrations/starbox/server.py` | +67 −42 | 安全动作表、`_ground_vehicle_for`、`_annotate_vehicle_frame`（帧加 `type/className/vehicle_type` 等）、拒绝按键模拟动作（`action_unavailable_no_key_simulation`） |

其余 `core/__init__`、`beichen`、`custom_voices`、`mobile_bridge`、`quantum_db`、`sfx`、`softvoice`、`titan`、`integrations/contracts`、`integrations/starbox/baseline`、`starbox/desktop` 归一化后与上游 v0.2.1 相同。

> 注：`StarBox_17\StarBao1\voice\engine` 的 `ai_brain.py`、`bridge.py`、`fast_alerts.py` 与主工作区不同（且多出一批 `tts_cache`），本次以主工作区 `StarBox_17\voice\engine` 为准。

---

## 4. 模块级差异总表（0.2.2 exe 字节码比对）

| 模块 | 对上游 v0.2.1 | 对星盒内置 0.2.1 | 结论 |
|---|---|---|---|
| `core.fast_alerts` | 4 函数改（`__init__`、`evaluate`、`_vital_eta`、`emit`），新增 `_interval_cd`、`emit_threshold` | 11 函数不同，缺星盒独有 `spoken_ship_name`、`sustained`、`clear_sustained` | **唯一有实质新功能的模块**，也是最难合并的模块 |
| `core.bridge` | 仅 3 处（模块导入、`__init__` 建 `FlightRecorder`、`_on_frame` 调 `record_frame`） | 缺星盒 11 个语音/AI/音色函数（另有 4 个生成器表达式）；`_tick_autoland_unlocked` 与 `_read_config` 也不同 | 新功能只有飞行日志接入；其余是「少了星盒补丁」 |
| `core.flight_recorder` | 新增（星盒无） | 新增 | 全新模块 |
| `main`（主脚本） | `APP_VERSION` 0.2.2；默认配置新增 17 个键（见 §5.5） | — | 星盒不运行 `main.py`，只需同步默认配置概念 |
| `core.actions` | 与上游 v0.2.1 相同 | 多 9 个按键模拟函数（`_Input`、`_InputData`、`_Keyboard`、`_game_window`、`_send_chord`、`parse_hotkey` 等） | **0.2.2 仍会模拟按键，与星盒边界冲突，禁止覆盖** |
| `core.ai_brain` | 与上游 v0.2.1 相同 | 4 函数不同（0.2.2 带回 PIPS/HOLD/autoland 指令映射） | 同上，禁止覆盖 |
| `core.integrations.starbox.server` | 与上游 v0.2.1 相同 | 缺星盒 `_ground_vehicle_for`、`_annotate_vehicle_frame` 等 5 处改动 | 0.2.2 自带的是旧版集成，**不可覆盖** |
| `core.telemetry` | 与上游 v0.2.1 相同 | 缺 7 个地面载具/供电子字段 | 禁止覆盖 |
| `core.ship_specs` | 与上游 v0.2.1 相同 | 缺星盒地面载具白名单 | 禁止覆盖 |
| `core.beichen` / `custom_voices` / `mobile_bridge` / `quantum_db` / `sfx` / `softvoice` / `titan` / `integrations.*` / `proto.*` | 相同 | 与星盒内置相同或仅行尾差异 | 无变化 |

> 比对方法：解出 0.2.2 的 PYZ 字节码，与星盒 `voice/engine` 源码用同一 Python 3.12 编译后的 code object 做函数级 token 比对（忽略行号与跳转偏移），再对差异函数逐条反汇编核对常量、调用与配置键。

---

## 5. 0.2.2 实际新增 / 变化的行为（逐项）

### 5.1 8 项阈值告警独立提醒频率（`core/fast_alerts.py`）

- 新增内部函数 `_interval_cd(key, default)`：读配置值并归一化——`<0` → `-1.0`（仅提醒一次）；`==0` → `None`（跟随全局冷却 / 星盒的全局告警频率）；`>0` → 秒数。
- 新增 `emit_threshold(code, message, indicator=True, interval_cd=None)`：
  - `interval_cd = -1` 时：若该 code 不在 `self._once_fired` 才播报，播完加入集合；恢复后由评估逻辑 `discard` 重新武装。
  - `interval_cd >= 0`（或 `None`）时：以该值作为 `cooldown` 调 `emit()`。
- `emit()` 新签名 `(code, message, indicator=True, cooldown=None)`：`cooldown=None` 用全局 `self.cooldown`，否则 `max(0.0, cooldown)`。
- 覆盖的告警与配置键（默认值来自 0.2.2 `main.py`）：

| 告警 | 阈值键（默认） | 频率键（默认） |
|---|---|---|
| 护盾危险 `SHIELD_CRITICAL` | `shield_critical_pct` (15) | `shield_crit_interval_s` (0 = 跟随冷却) |
| 护盾偏低 `SHIELD_LOW` | `shield_low_pct` (35) | `shield_low_interval_s` (0) |
| 氢燃料不足 `HYDROGEN_LOW` | `hydrogen_fuel_low_pct` (25) | `h2_low_interval_s` (20) |
| 量子燃料不足 `QUANTUM_LOW` | `quantum_fuel_low_pct` (20) | `qt_low_interval_s` (20) |
| 生命值低 `HEALTH_LOW` | `health_low_pct` (50) | `health_low_interval_s` (20) |
| 水分低 `THIRST_LOW` / ETA | `thirst_low_pct` (25，新增可配键) | `thirst_low_interval_s` (20) |
| 饥饿低 `HUNGER_LOW` / ETA | `hunger_low_pct` (25，新增可配键) | `hunger_low_interval_s` (20) |
| 诱饵余量 `COUNTERMEASURE_LOW` | `countermeasure_low_count` (5) | `cm_low_interval_s` (-1 = 仅提醒一次，消耗后再报) |

- 其余体征（血氧、心率、体温）改用 `vitals_remind_interval_s`（默认 20s）作为冷却；`health_low_interval_s` / `thirst_low_interval_s` / `hunger_low_interval_s` 未配置时也回落到该键。
- 恢复重新武装：护盾 / 氢 / 量子 / 生命值 / 饥饿 / 水分回升到「阈值 +5」以上时 `discard` 对应的 once-fired 记录。
- 新增实例字段：`_actor_is_dead = False`、`_once_fired = set()`。

### 5.2 驾驶员阵亡静默（`core/fast_alerts.py`）

- 判定：`snapshot["actor_dead"] is True` 或 `hp <= 0` → `_actor_is_dead = True`。
- 恢复：`snapshot["actor_respawned"] is True` 或 `hp > 5` → `_actor_is_dead = False`。
- 阵亡期间：清空饥饿/水分速率窗口、`_last_health_reported`，丢弃 `HEALTH_LOW`、`HUNGER_LOW`、`HUNGER_ETA_LOW`、`THIRST_LOW`、`THIRST_ETA_LOW` 的一次性记录，并跳过生命值、血氧、心率、饥饿、水分、体温的全部循环评估。
- 生命值判断额外加了 `hp > 0` 前置（`0 < hp <= 阈值`），避免血量归零时仍报「生命值偏低」。
- 注意：星盒内置 0.2.1 已有 `actor_dead` / `actor_respawned` 处理，但用途不同（触发装备检查与交通委彩蛋、播报 `ACTOR_RESPAWNED`），**没有**阵亡静默。

### 5.3 饱食 / 水分 ETA 误报修复（`core/fast_alerts.py`）

| 项目 | 0.2.1（上游 / 星盒本地均为此值） | 0.2.2 |
|---|---|---|
| `_vital_eta` 预测窗口 | `dt >= 20s` 且 `drop >= 0.3%` | `dt >= 60s` 且 `drop >= 1.5%` |
| ETA 播报上限 | `<= 900s`（15 分钟） | `<= 600s`（10 分钟） |
| ETA 触发前置 | 无当前值门槛 | 当前饱食/水分 `<= max(40.0, 阈值 + 15.0)` |
| 低量阈值 | 上游写死 25；星盒本地已改为 `hunger_low_pct` / `thirst_low_pct`（默认 25） | 与星盒本地一致（可配，默认 25） |

- 进食/饮水后重置窗口、`cur_val <= 0` 清窗口等逻辑未变。

### 5.4 本地飞行黑匣子 `core/flight_recorder.py`（全新）

- 类 `FlightRecorder(logs_dir, enabled=True)`：
  - `_append(event, payload)`：`logs_dir.mkdir(parents=True, exist_ok=True)`，追加写 `logs/flight_YYYYMMDD.jsonl`，每行 `{ts: "YYYY-MM-DD HH:MM:SS.mmm"(本地时间), mono_s: round(monotonic,3), event, ...payload}`，UTF-8、`ensure_ascii=False`。
  - `record_frame(snapshot)`：仅当 `enabled`、`isinstance(snapshot, dict)`、`connected is True` 且 `mode == "live"` 时记录。
- 记录的事件（从字节码常量还原）：
  - `quantum_start`：`ship, destination, dist_m, game_eta_s, qt_fuel_pct, location`
  - `quantum_tick`：`ship, destination, elapsed_s, dist_m, game_eta_s, qt_fuel_pct, speed_mps`
  - `quantum_end`：`ship, destination, next_state, actual_duration_s, qt_fuel_pct, location`
  - `combat_shield`：`ship, shields{front,back,left,right,avg}, hull_pct, warnings, engines_on, power_on`（警告以战斗相关前缀开头、或护盾下降/受击标志变化时触发，带 0.2s 级冷却）
  - `hull_change`：`ship, hull_pct, prev_hull_pct, shields_avg, warnings`（船体变化 >0.3%）
  - `pilot_health`：`health_pct, prev_health_pct, oxygen_pct, g_force`（变化 >0.5%）
- `core/bridge.py` 接入（0.2.2 对上游 v0.2.1 的全部改动）：
  - 模块级 `from .flight_recorder import FlightRecorder`；
  - `VerseBridge.__init__`：`self._recorder = FlightRecorder(self.config_path.resolve().parent / "logs")`（**未读任何配置开关，默认开启**）；
  - `VerseBridge._on_frame`：每帧更新 `_last_frame` 后调用 `self._recorder.record_frame(snapshot)`。
- 对星盒的影响：若把这段搬进星盒，日志会写到 `voice/logs/flight_YYYYMMDD.jsonl`，持续增长且包含船名、地点名、玩家生命体征；星盒目前无该目录，也无开关。是否移植、是否默认关闭需要单独决定。

### 5.5 `main.py` 默认配置与版本（0.2.2）

- `APP_VERSION`：`0.2.1` → `0.2.2`。
- `alert_thresholds` 默认新增键：
  `shield_low_interval_s=0`、`shield_crit_interval_s=0`、`h2_low_interval_s=20`、`qt_low_interval_s=20`、`health_low_interval_s=20`、`thirst_low_pct=25`、`thirst_low_interval_s=20`、`hunger_low_pct=25`、`hunger_low_interval_s=20`、`cm_low_interval_s=-1`、`vitals_remind_interval_s=20`；
  以及 6 个开关默认键：`enable_quantum_alerts`、`enable_vitals_alerts`、`enable_warning_lights`、`enable_countermeasure_alerts`、`enable_cabin_env_alerts`、`enable_weapon_self_check`（均为 `True`，这些开关在 0.2.1 代码里已存在，只是没写进默认配置）。
- `main.py` 其余 56 个函数与上游 v0.2.1 完全相同，无新增函数。

### 5.6 RWR 音效文件（`sounds/`）

- 0.2.1（上游与星盒内置相同）`core/sfx.py` 已引用 `rwr_lock`、`rwr_missile`、`rwr_lock_spo15`、`rwr_missile_spo15`，但 `sounds/` 只带 `gpws.*` 与 `touchdown.mp3`；首次使用时由 `_ensure_builtin_rwr_wav()` 现场合成写到 `sounds/<name>.wav`。
- 0.2.2 直接预置 `rwr_lock.wav`、`rwr_missile.wav`，`find_cue` 会优先命中文件，不再走合成。`sfx.py` 代码本身无变化。

---

## 6. 与星盒内置 0.2.1 的「反向差异」：0.2.2 没有的星盒能力

以下能力在星盒当前 0.2.1 中存在、在 0.2.2 exe 中**完全不存在**（不是版本旧，而是 0.2.2 走的是上游主线，未包含星盒后续补丁）：

### 6.1 `core/fast_alerts.py`

- `BOARDING_EVENT_CODES`（`STATE_ENTER_SEAT`、`BOARDING_SHIP`、`TRAFFIC_SAFETY_EGG`、`PREFLIGHT_GEAR_CHECK`、`WEAPON_SELF_CHECK_START`、`WEAPON_SELF_CHECK`）与 `last_emitted`：登舰事件不受 5 秒节流影响。
- `spoken_ship_name()`：船名只取本地化第一行；入座播报带船名（「指挥官，检测到已登舰，当前飞船XXX…」）以及 `_boarding_ship_pending` 延迟补报（20 秒窗口，等 `vehicle.state`）。
- `sustained(code, message, *, interval_key, default_interval, indicator)` / `clear_sustained()`：星盒自有的持续告警控频体系（12 处调用，配置键 `health_alert_interval_s`、`oxygen_alert_interval_s`、`heart_rate_alert_interval_s`、`body_temp_alert_interval_s`、`shield_alert_interval_s`、`hydrogen_low_interval_s`、`hydrogen_eta_interval_s`、`quantum_low_interval_s`、`thirst_alert_interval_s`、`thirst_eta_interval_s`、`hunger_alert_interval_s`、`hunger_eta_interval_s`）以及 `alert_frequency_s` 全局频率。
- 护盾恢复窗口（恢复充电期间取消持续低盾/破盾告警）。
- `SpeechQueue` 的 `event=True` 一次性事件播报模式（不占告警节流预算）。

### 6.2 其它模块

- `core/actions.py`：星盒删掉的 9 个按键模拟函数（`SendInput`、`_Keyboard`、`_send_chord`、`parse_hotkey` 等）在 0.2.2 中**全部存在**。
- `core/ai_brain.py`：0.2.2 仍含配电（`reset_balance`、加一格电等）与 `autoland` 指令映射、含相关提示词示例。
- `core/bridge.py`：0.2.2 缺星盒 11 个语音/AI/音色函数（另有 4 个生成器表达式）——`get_voice_settings`、`update_voice_settings`、`apply_voice_preset`、`configure_ai_brain`、`_get_voice_settings_unlocked`、`_voice_catalog`、`_voice_roots`、`_offline_voice_available`、`_mask_key`，以及模块级 `alert_freq_cycle`、`alert_freq_label`（星盒环形语音工具栏、AI 大脑、音色目录、话痨/高冷预设全靠它们）；`_tick_autoland_unlocked` 也不同（星盒有 `_retry_gear` 重试窗口、4 次重试后提示手动放架，且不依赖模拟按键）。
- `core/integrations/starbox/server.py`：0.2.2 缺 `_ground_vehicle_for`、`_annotate_vehicle_frame`，帧里没有 `type` / `className` / `vehicle_type` / `coolers_on` / `sensors_on` / `shield_generators_on` / `shield_emitters_on` / `weapons_powered`，拒绝动作码仍是旧的 `action_not_whitelisted` 而非 `action_unavailable_no_key_simulation`；安全动作表也不同。
- `core/telemetry.py`：0.2.2 缺 `ship_class`、`vehicle_type`（`VEHICLE_TYPE_GROUND/SPACESHIP/GRAVLEV/BOAT`）以及 5 个供电布尔字段。
- `core/ship_specs.py`：0.2.2 用上游旧的正则和旧签名 `is_ground_vehicle(ship_name, snapshot=None)`，无星盒的地面载具白名单与 ATLS/ATLAS/HM6 排除规则。

### 6.3 配置键冲突（合并时必须处理）

| 语义 | 星盒 0.2.1 现有键（已在 `voice/config.json` 使用） | 0.2.2 新键 |
|---|---|---|
| 生命值低 | `health_alert_interval_s`（60） | `health_low_interval_s`（默认 20） |
| 水分 | `thirst_alert_interval_s`（300） | `thirst_low_interval_s`（默认 20） |
| 饥饿 | `hunger_alert_interval_s`（300） | `hunger_low_interval_s`（默认 20） |
| 护盾 | `shield_alert_interval_s`（60） | `shield_low_interval_s` / `shield_crit_interval_s`（默认 0） |
| 氢 / 量子燃料 | `hydrogen_low_interval_s`、`quantum_low_interval_s`（60） | `h2_low_interval_s`、`qt_low_interval_s`（默认 20） |
| 诱饵 | 无独立键（走全局） | `cm_low_interval_s`（默认 -1） |
| 全局频率 | `alert_frequency_s`（10，星盒 UI「告警频率」滑块） | 无此概念（直接按 `cooldown_seconds` + 各 `*_interval_s`） |

两套体系叠加会出现「同一告警听谁的间隔」的问题，且默认值不同（20s vs 60s/300s）。

---

## 7. 与星盒约束的冲突点

1. **模拟按键**：0.2.2 公告明写「部分操作会模拟按键」，`core/actions.py`、`core/ai_brain.py` 与上游 v0.2.1 字节码一致，含 `SendInput`、`_send_chord`、`parse_hotkey` 及 `PIPS`/`HOLD_ACTIONS`/`autoland` 指令映射。直接使用 0.2.2 会违反星盒「不模拟按键」硬约束，也会重新引入已删除的入口与配置项。
2. **自带 Web UI 不适用于星盒**：新增的 8 个提醒频率下拉框与水分/饥饿滑块在 VerseCopilot 自己的 `ui/`；星盒 App 的语音设置面板（`cockpit.js` 的 `VOICE_TUNING_DEFAULT`）目前只有全局「告警频率」、防刷屏冷却、护盾危险阈值、氢/量子/水分/饥饿阈值、诱饵余量 10 项，没有分项频率下拉框，需要用星盒 UI 另行实现。
3. **飞行日志默认开启**：`FlightRecorder(..., enabled=True)` 未接配置，若移植需决定是否暴露开关、目录位置、保留天数，并评估对 `StarBoxBridge.exe` 体积/写入的影响。
4. **版本标识文案**：星盒 `voice/starvoice_worker.py` 的 `voice_version: "0.2.1"`、`app/public/cockpit.js` 多处 `0.2.1`（含「关于星盒」致谢文案「当前内置版本为 v0.2.1」）以及 README / 说明书均写死 0.2.1，升级时须同步，并同步 `harmony` rawfile www 与 `desktop/StarBoxDesktop/Resources/web.zip`。

---

## 8. 若决定吸收 0.2.2：建议的最小移植清单（仅建议，本次未执行）

| 0.2.2 变化 | 建议 |
|---|---|
| 阵亡静默（§5.2） | 可移植；与星盒现有 `actor_dead` 彩蛋/装备检查逻辑并存（星盒分支在 `_actor_is_dead` 时跳过体征块即可，不影响彩蛋钩子） |
| ETA 收紧（§5.3） | 可移植；注意星盒本地 `_vital_eta` 与 ETA 条件在 `fast_alerts.py` 约 740–790 行，需保留星盒 `sustained()` 调用方式 |
| 8 项阈值独立频率（§5.1） | 需设计合并方案：建议复用星盒已有 `*_alert_interval_s` 语义或新增独立键并明确优先级，避免 `alert_frequency_s` 与 `_interval_cd` 双重门控；`emit()` 增加 `cooldown` 参数、`_interval_cd`/`emit_threshold`/`_once_fired` 可原样引入 |
| 飞行黑匣子（§5.4） | 可选；如移植建议加配置开关（默认关或仅在用户开启诊断时记录），并放在 `voice/logs` 之外或加清理策略 |
| RWR 预置 WAV（§5.6） | 可把 `sounds/rwr_lock.wav`、`sounds/rwr_missile.wav` 拷入 `voice/engine/sounds/`，无代码改动；同时需重新打包 `runtime.zip`、`StarBoxBridge.exe` |
| `main.py` 默认键（§5.5） | 按星盒 `starvoice_worker.py` 的 `th.setdefault(...)` 方式补齐需要的键 |
| `actions.py` / `ai_brain.py` / `bridge.py` 语音接口 / `starbox/server.py` / `telemetry.py` / `ship_specs.py` | **不要**从 0.2.2 覆盖；星盒本地版本更新且符合约束 |

---

## 9. 复核用产物（工作区，非项目文件）

解包与比对脚本、反汇编中间产物位于本次会话工作区 `...\agents\m_0cwrfBZ2SwK\` 及同级 `workspace\`：

- `verse_0.2.2\`（解压的 8 个文件）、`verse_0.2.2_extracted\CArchive\`、`verse_0.2.2_extracted\PYZ\`（1,468 个 pyc）
- `upstream_VerseCopilot\`（上游 main，v0.2.1 源码）
- 脚本：`extract_pyi.py`、`compare_pyc.py`、`diff_func.py`、`tokdiff.py`
- 比对输出：`cmp_out1.txt`、`cmp_out2.txt`、`diff_ui_v021_to_v022.txt`、`tok_fa_evaluate.txt`、`sb_local_patches_summary.txt` 等