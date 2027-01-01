package com.fuyoo.starbox;

import java.util.regex.Pattern;

/** 界面报错统一去掉 IP：免得把服务器/桥接地址暴露给普通用户。 */
final class SafeText {
    private static final Pattern URL_IP = Pattern.compile("(?i)https?://(?:\\d{1,3}\\.){3}\\d{1,3}(?::\\d{1,5})?");
    private static final Pattern IPV4 = Pattern.compile("(?<![0-9A-Za-z])(?:\\d{1,3}\\.){3}\\d{1,3}(?::\\d{1,5})?(?![0-9A-Za-z])");
    private SafeText() {}
    static String noIp(String s) {
        if (s == null || s.isEmpty()) return s;
        String t = URL_IP.matcher(s).replaceAll("服务器");
        return IPV4.matcher(t).replaceAll("服务器");
    }
}
