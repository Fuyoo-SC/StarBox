# 17.0.6Beta 调整轮 · 小队协议 v2 扩展契约（前端 / Android / 后端共同遵守）

> 本文件是 2026-12-25 调整轮的增量契约，叠加在 `docs/squad-protocol.md`（v1，已冻结）之上。
> 只增字段，不删除、不改名任何 v1 字段；未实现 v2 的旧节点仍可互通（缺字段按“未知”处理）。

## 1. 成员摘要 MemberSummary v2（2Hz 上报 → 房主 → RoomSnapshot.members[]）

在 v1 字段基础上新增：

```jsonc
{
  "ship": {
    // v1: name, className, maker, type, health, shield, faces[], landed, quantum{state,dest,etaSeconds}
    "mode": "SCM" | "NAV" | "STEALTH" | ""   // vehicle.masterMode.mode：NAV=巡航/导航(非战斗)；SCM/STEALTH=战斗；""=未知(步行等)
  },
  "vitals": {
    // v1: health, oxygen
    "hunger": 0.72,      // 0..1 = actor.vitals.hunger.current / max；无数据为 null
    "thirst": 0.65,      // 0..1 = actor.vitals.thirst.current / max；无数据为 null
    "drug": 0.05,        // 0..1 = actor.vitals.intoxicationLevel / 100（血药浓度 BDL，>0.20 视为异常）；无数据为 null
    "radiation": 0.02    // 原始 actor.environment.ambientRadiationRate（>0.1 视为异常，与星盒现有告警阈值一致）；无数据为 null
  },
  "location": "罗伯茨太空工业",  // 始终共享（不再受 identity.shareLocation 门控）；取 actor.location.hierarchy 末项 displayName，≤48 字符；""=未知
  "micOn": true,                 // 本机对讲机麦克风开关（false 时其他成员栏显示角标）
  "speakerOn": true              // 本机对讲机扬声器开关（false 时其他成员栏显示角标）
}
```

阈值（仅前端/摘要判定用，不新增服务端事件）：
- 饥饿异常：hunger < 0.50；水分异常：thirst < 0.50；血药浓度异常：drug > 0.20；辐射异常：radiation > 0.1（原始值）。
- 任意一项异常 → 该成员栏黄色主题；死亡（vitals.health === 0 / state=dead）→ 红色主题。

## 2. 护盾相关告警门控（巡航模式不告警）

- `ship.mode === "NAV"` 时：
  - 后端 `detectMemberEvents` 不发 `member.shield_break`；`deriveState` 不用护盾判 critical/hurt（只看船体与生命）；从 NAV 切回 SCM 后恢复正常逻辑（下次护盾掉到阈值再报）。
  - 前端 `squadEventInfo` / 成员状态 pill / 顶栏小队键红点：NAV 时护盾为 0 不算 critical。
- `ship.mode` 为 `"SCM"`、`"STEALTH"` 或 `""` 时保持 v1 逻辑（未知按战斗处理）。

## 3. 对讲机（Radio）本机 API（需 X-MFD-Token，公网 `/api/squad/remote/*` 不暴露）

### GET `/api/squad/state` 新增字段 `radio`

```jsonc
"radio": {
  "mode": "off" | "vox" | "ptt",   // off=关闭；vox=保持开启；ptt=按下说话
  "micOn": true, "speakerOn": true,
  "micVolume": 100, "speakerVolume": 100,   // 0..200 (%)
  "available": true,               // 音频设备/worker 是否可用；false 时 message 给出可读原因
  "active": false,                 // 是否正在房间内对讲（已入队且 mode != off）
  "transmitting": false,           // 本机当前是否在发音频（vox&micOn，或 ptt 按住中）
  "message": ""
}
```

### POST `/api/squad/radio`

请求体（字段均可选，按需局部更新）：`{ "mode"?, "micOn"?, "speakerOn"?, "micVolume"?, "speakerVolume"?, "ptt"? }`
- `ptt`: true=按下开始发送，false=松开停止（仅 `mode==="ptt"` 时有意义）。
- 返回：`{ "ok": true|false, "radio": { …同 GET… }, "error"?: "…", "message"?: "…" }`
- 配置持久化（重启后保留，默认 `mode:"off", micOn:true, speakerOn:true, micVolume:100, speakerVolume:100`）。
- `micOn`/`speakerOn` 改变后 1 秒内反映到对端成员摘要。
- 设备/worker 不可用时：不崩溃，`available:false` + 可读 `message`。

### 音频传输

- 采样：PCM s16le 单声道 8000 Hz，20 ms/帧（320 字节），JSON 内 base64。
- 路由：房主做星型转发（发送者 → 房主 → 其余所有在线成员）；LAN（HTTP + SSE）、UDP P2P、自建中继三条链路都要能转发音频。
- 接收端仅在 `speakerOn` 且 `mode!=="off"` 时播放；音量按 `speakerVolume`；发送端音频源音量按 `micVolume`。
- 当本机正在做 `/api/voice/ptt`（语音识别长按）时，暂时挂起对讲机采集，松开后恢复。
- 日志不得输出任何音频内容或明文玩家名。

## 4. 语音识别（中心圈长按大气泡）

复用现有 `POST /api/voice/ptt {action:'press'|'release'}` 与响应 `{ok,status,text,reply,message}`，后端无需新接口（只需保证与对讲机采集互斥，见 3）。

## 5. 已固定的 UI 键（Web 与 Android 同名 key）

- 小队成员栏：`sq:mem:<memberId>`（点按展开/收起二级面板，含右侧倒三角同热区）
- 对讲机：`sq:radio:off` / `sq:radio:vox` / `sq:radio:ptt`（模式）、`sq:radio:mic`、`sq:radio:spk`、`sq:radio:pttv`（按住说话键，仅 ptt 模式）、滑条 `sq:slider:mic` / `sq:slider:spk`
- 其余沿用 v1：`__squadopen`、`__squadback`、`sq:create`、`sq:join`、`sq:leave`、`sq:rotate`、`sq:invite`、`sq:alerts`、`sq:kick:<id>`、`sq_field:<room|host|code|invite>`