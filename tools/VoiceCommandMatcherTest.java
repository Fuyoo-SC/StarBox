// 匹配器的电脑端自测，不需要安卓设备：
//   javac -encoding UTF-8 -d build_test android/java/com/scmfd/app/VoiceCommandsData.java \
//       android/java/com/scmfd/app/PinyinData.java \
//       android/java/com/scmfd/app/VoiceCommandMatcher.java tools/VoiceCommandMatcherTest.java
//   java -cp build_test VoiceCommandMatcherTest
import com.fuyoo.starbox.VoiceCommandMatcher;

public class VoiceCommandMatcherTest {
    static int pass = 0, fail = 0;

    static void expect(String text, String action) {
        VoiceCommandMatcher.Match m = VoiceCommandMatcher.match(text, false);
        boolean ok = action == null ? (m.action == null && !m.ambiguous) : action.equals(m.action);
        if (ok) pass++; else { fail++; System.out.println("FAIL  \"" + text + "\" -> " + m.action + " (" + m.label + ", " + m.method + " " + m.score + ", amb=" + m.ambiguous + ") expected " + action); }
    }

    static void expectPy(String text, String action, String methodPrefix) {
        VoiceCommandMatcher.Match m = VoiceCommandMatcher.match(text, true);
        boolean ok = action == null ? (m.action == null && !m.ambiguous) : (action.equals(m.action) && (methodPrefix == null || m.method.startsWith(methodPrefix)));
        if (ok) pass++; else { fail++; System.out.println("FAIL py \"" + text + "\" -> " + m.action + " (" + m.label + ", " + m.method + " " + m.score + ", amb=" + m.ambiguous + ") expected " + action + " [" + methodPrefix + "]"); }
    }

    static void expectConfirm(String text, boolean confirm, boolean ambiguous) {
        VoiceCommandMatcher.Match m = VoiceCommandMatcher.match(text, false);
        if (m.confirm == confirm && m.ambiguous == ambiguous) pass++;
        else { fail++; System.out.println("FAIL  confirm/amb \"" + text + "\" -> confirm=" + m.confirm + " amb=" + m.ambiguous + " expected " + confirm + "/" + ambiguous); }
    }

    public static void main(String[] args) {
        expect("收起起落架", "v_retract_landing_system");
        expect("放下起落架", "v_deploy_landing_system");
        expect("起落架", "v_toggle_landing_system");
        expect("收放起落架", "v_toggle_landing_system");
        expect("请帮我打开护盾", "v_power_set_shields_on");
        expect("关闭护盾", "v_power_set_shields_off");
        expect("护盾", "v_power_toggle_shields");
        expect("关灯", "v_lights_off");
        expect("打开船灯", "v_lights_on");
        expect("船灯", "v_lights");
        expect("一键启动", "__start");
        expect("启动飞船", "__start");
        expect("关闭主电源", "v_power_set_off");
        expect("断电", "v_power_set_off");
        expect("主电源", "v_power_toggle");
        expect("关闭引擎", "v_power_set_thrusters_off");
        expect("引擎电源", "v_power_toggle_thrusters");
        expect("量子跃迁", "v_toggle_qdrive_engagement");
        expect("跃迁", "v_toggle_qdrive_engagement");
        expect("打开量子引擎", "v_toggle_qdrive_engagement");
        expect("开舱门", "v_open_all_doors");
        expect("打开舱门", "v_open_all_doors");
        expect("关闭全部舱门", "v_close_all_doors");
        expect("锁定舱门", "v_lock_all_doors");
        expect("手电筒", "toggle_flashlight");
        expect("打开手电", "toggle_flashlight");
        expect("把护盾打开", "v_power_toggle_shields");
        expect("扫描", "v_scanning_trigger_scan");
        expect("采矿模式", "v_set_mining_mode");
        expect("战斗模式", "v_master_mode_set_scm");
        expect("巡航模式", "v_master_mode_set_nav");
        expect("机翼展开", "v_transform_deploy");
        expect("机翼收起", "v_transform_retract");
        expect("垂直起降开", "v_vtol_on");
        expect("打开垂直起降", "v_vtol_on");
        expect("关闭垂直起降", "v_vtol_off");
        expect("今天天气怎么样", null);
        expect("取消", null);
        expect("确认", null);
        expect("打开音乐", null);
        expectConfirm("关闭主电源", true, false);
        expectConfirm("主电源", true, false);
        expectConfirm("关闭引擎", true, false);
        expectConfirm("护盾", false, false);
        expect("起落加", "v_toggle_landing_system");

        // 拼音优先关闭时，同音字不认识
        expect("护顿", null);
        expect("关等", null);
        // 拼音优先打开后，先按拼音锁定关键字（同音不同字也能对上）
        expectPy("护顿", "v_power_toggle_shields", "pinyin");
        expectPy("关等", "v_lights_off", "pinyin");
        expectPy("起落加", "v_toggle_landing_system", "pinyin");
        expectPy("打开户盾", "v_power_set_shields_on", "pinyin");
        expectPy("关闭隐擎", "v_power_set_thrusters_off", "pinyin");
        expectPy("收起起落加", "v_retract_landing_system", "pinyin");
        expectPy("打铠户盾", "v_power_set_shields_on", "pinyin");
        expectPy("今天天气怎么样", null, null);
        expectPy("打开音乐", null, null);
        expectPy("取消", null, null);

        // 自检：所有别名在两种模式下都该命中自己的动作，顺便看有没有拼音撞车的别名
        int aliasTotal = 1, aliasBad = 0;
        for (String[] cmd : com.fuyoo.starbox.VoiceCommandsData.COMMANDS) {
            String action = cmd[0];
            for (String alias : cmd[3].split("\\|")) {
                aliasTotal++;
                VoiceCommandMatcher.Match a = VoiceCommandMatcher.match(alias, false);
                if (!action.equals(a.action)) { fail++; aliasBad++; System.out.println("ALIAS FAIL(off) " + alias + " -> " + a.action + " expected " + action + " amb=" + a.ambiguous + " note=" + a.note); }
                VoiceCommandMatcher.Match b = VoiceCommandMatcher.match(alias, true);
                if (!action.equals(b.action)) { fail++; aliasBad++; System.out.println("ALIAS FAIL(on) " + alias + " -> " + b.action + " (" + b.method + ") expected " + action + " amb=" + b.ambiguous + " note=" + b.note); }
            }
        }
        System.out.println("aliases checked: " + (aliasTotal - 1) + ", bad: " + aliasBad);
        System.out.println("pass=" + pass + " fail=" + fail);
        if (fail > 0) System.exit(1);
    }
}
