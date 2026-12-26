import com.fuyoo.starbox.VoiceCommandMatcher;
import com.fuyoo.starbox.WakeWords;

public class WakeWordsTest {
    static int pass = 0, fail = 0;
    static void check(String name, boolean ok, String detail) {
        if (ok) { pass++; }
        else { fail++; System.out.println("FAIL " + name + "  " + detail); }
    }
    static void strip(String raw, String csv, String expectRest, boolean expectMatched, boolean expectCmd) {
        WakeWords.Strip s = WakeWords.stripWake(raw, csv);
        boolean ok = s.matched == expectMatched && s.hasCommand == expectCmd && expectRest.equals(s.rest);
        check("strip(" + raw + "," + csv + ")", ok,
                "got matched=" + s.matched + " cmd=" + s.hasCommand + " rest=[" + s.rest + "] wake=" + s.wake);
    }
    public static void main(String[] args) {
        WakeWords.Config cfg = WakeWords.build("星盒|星盒星盒|小星盒|星际星盒", "");
        check("cfg presets count", cfg.stripCsv.equals("星盒|星盒星盒|小星盒|星际星盒"), cfg.stripCsv);
        check("cfg inline lines", cfg.inline.split("\n").length == 4 && cfg.inline.contains("x īng h é @星盒")
                && cfg.inline.contains("x iǎo x īng h é @小星盒"), cfg.inline);
        check("cfg err empty", cfg.error.isEmpty(), cfg.error);

        // 自定义词
        check("custom valid", WakeWords.validateCustom("打开护盾").isEmpty(), "");
        check("custom short", !WakeWords.validateCustom("星").isEmpty(), "");
        check("custom long", !WakeWords.validateCustom("五个汉字唤醒").isEmpty(), "");
        check("custom non-cjk", !WakeWords.validateCustom("星he").isEmpty(), "");
        check("custom rare", !WakeWords.validateCustom("兙盒").isEmpty(), "");
        WakeWords.Config c2 = WakeWords.build("", "小星");
        check("custom inline", c2.inline.equals("x iǎo x īng @小星") && c2.stripCsv.equals("小星") && c2.error.isEmpty(),
                c2.inline + " | " + c2.stripCsv + " | " + c2.error);
        WakeWords.Config c3 = WakeWords.build("", "兙盒");
        check("custom bad fallback", c3.stripCsv.equals("星盒") && !c3.error.isEmpty(), c3.stripCsv + "|" + c3.error);

        // 剥唤醒词（含 ASR 同音错字）
        strip("星盒打开护盾", "星盒", "打开护盾", true, true);
        strip("星河打开护盾", "星盒", "打开护盾", true, true);
        strip("心和打开护盾", "星盒", "打开护盾", true, true);
        strip("新核打开护盾", "星盒", "打开护盾", true, true);
        strip("星盒", "星盒", "", true, false);
        strip("心", "星盒", "心", false, false);
        strip("星河", "星盒", "", true, false);
        strip("小心和", "小星盒", "", true, false);
        strip("小心和收起其落价", "小星盒", "收起其落价", true, true);
        strip("星际星河打开护盾", "星际星盒", "打开护盾", true, true);
        strip("新核心河", "星盒星盒", "", true, false);
        strip("星盒星盒打开护盾", "星盒", "打开护盾", true, true);
        strip("打开护盾", "星盒", "打开护盾", false, true);
        strip("关闭主电源", "星盒", "关闭主电源", false, true);
        strip("嗯，星盒 打开护盾", "星盒", "打开护盾", true, true);
        strip("小心打开护盾", "小星", "打开护盾", true, true);
        strip("星盒，打开护盾", "星盒", "打开护盾", true, true);

        System.out.println("WakeWordsTest pass=" + pass + " fail=" + fail);
        if (fail > 0) System.exit(1);
    }
}
