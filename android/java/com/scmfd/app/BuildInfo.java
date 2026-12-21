package com.scmfd.app;

/** App version shown inside the UI and compared against releases for update checks. */
public final class BuildInfo {
    private BuildInfo() {}
    /** Keep in sync with AndroidManifest.xml android:versionName. */
    public static final String VERSION = "16.9.6";
}
