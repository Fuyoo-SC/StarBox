"""Exercise the actual voice service's reminder state in isolation, with no worker or game."""
import json
from pathlib import Path
import sys
import threading
from unittest.mock import patch

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'voice' / 'engine'))


def offline(event, _args):
    if event in {'socket.connect', 'socket.bind', 'subprocess.Popen', 'os.system'}:
        raise AssertionError('An offline reminder attempted an external action')


sys.addaudithook(offline)
from core import actions, bridge


def exercise():
    # Only initialize the pure state exercised below. Do not load user settings or audio devices.
    service = bridge.VerseBridge.__new__(bridge.VerseBridge)
    service._lock = threading.RLock()
    service._state = dict(connected=True, pilot=True, ship_class='fixture', ship_name='Panel',
                          player_name='virtual', speed_mps=125, master_mode='navigation',
                          altitude_m=60, landing_gear_down=False, is_landed=False)
    service._cfg = {'auto_landing': {'enabled': True, 'auto_deploy_gear': True, 'auto_engine_off': True}}
    service._last_frame = 10.0
    result = []
    with patch.object(bridge.time, 'monotonic', return_value=10.0) as now:
        assert service.landing_hint('start')['ok']
        approach = service._tick_landing_hint_unlocked(service._state)
        assert len(approach) == 3
        assert any('手动' in text and '起落架' in text for text in approach)
        assert service._autoland['stage'] == 'gear_check'
        assert not service._tick_landing_hint_unlocked(service._state)
        result.extend(approach)
        service._state.update(landing_gear_down=True, speed_mps=1.0)
        assert not service._tick_landing_hint_unlocked(service._state)
        assert service._autoland['stage'] == 'gear_deployed'
        service._state['is_landed'] = True
        assert not service._tick_landing_hint_unlocked(service._state)
        now.return_value = 10.79
        assert not service._tick_landing_hint_unlocked(service._state)
        now.return_value = 10.81
        landed = service._tick_landing_hint_unlocked(service._state)
        assert len(landed) == 1 and '手动关闭引擎' in landed[0]
        assert service._autoland == {'active': False, 'stage': 'landed'}
        result.extend(landed)
        for invalid in ({'pilot': False}, {'connected': False}, {'ship_class': 'changed'},
                        {'player_name': 'other'}, {'ship_name': 'replacement'}):
            assert service.landing_hint('start')['ok']
            assert not service._tick_landing_hint_unlocked({**service._state, **invalid})
            assert service._autoland == {'active': False, 'stage': 'idle'}
            assert not service._tick_landing_hint_unlocked(service._state)
        assert service.landing_hint('start')['ok']
        assert service.landing_hint('stop')['ok']
        assert not service._tick_landing_hint_unlocked(service._state)
        assert not service.landing_hint('retry')['ok']
        now.return_value = 20.0
        assert not service.landing_hint('start')['ok']
        service._last_frame = 20.0
        service._cfg['auto_landing']['enabled'] = False
        assert not service.landing_hint('start')['ok']
    return result


with patch.object(actions.ActionController, 'trigger', side_effect=AssertionError('Unexpected action')) as trigger:
    first = exercise()
    assert first == exercise()
    assert trigger.call_count == 0
    print(json.dumps({'case': 'AC02-09', 'replays': 2, 'actionCalls': trigger.call_count,
                      'reminders': first, 'invalidationsPerRun': 5, 'audioHardware': False},
                     ensure_ascii=False, indent=2))
