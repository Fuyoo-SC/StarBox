package com.fuyoo.starbox;

/** App version shown inside the UI and compared against releases for update checks. */
public final class BuildInfo {
    private BuildInfo() {}
    /** Keep in sync with AndroidManifest.xml android:versionName. */
    public static final String VERSION = "17.0.6-Alpha1260101_1";
    /** 关于页显示的详细版号，与 manifest versionName 后缀一致。 */
    public static final String BUILD_DETAIL = "0101_1";
}
