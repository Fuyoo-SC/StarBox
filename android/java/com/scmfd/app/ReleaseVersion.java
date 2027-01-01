package com.fuyoo.starbox;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Same precedence as the bridge: numeric major/minor/patch then Alpha, Beta, RC, final. */
final class ReleaseVersion {
    private static final Pattern LABEL=Pattern.compile("^v?(0|[1-9][0-9]{0,8})\\.(0|[1-9][0-9]{0,8})\\.(0|[1-9][0-9]{0,8})(?:-?(Alpha|Beta|RC)([0-9]{1,15})(?:_([0-9]{1,15}))?)?$",Pattern.CASE_INSENSITIVE);
    final long[] parts=new long[6];
    ReleaseVersion(String input) {
        Matcher match=LABEL.matcher(input==null?"":input);
        if(!match.matches())throw new IllegalArgumentException("无法识别版本");
        for(int i=0;i<3;i++)parts[i]=Long.parseLong(match.group(i+1));
        String stage=match.group(4);
        parts[3]=stage==null?3:stage.equalsIgnoreCase("rc")?2:stage.equalsIgnoreCase("beta")?1:0;
        parts[4]=stage==null?0:Long.parseLong(match.group(5));
        parts[5]=match.group(6)==null?0:Long.parseLong(match.group(6));
    }
    boolean stable(){return parts[3]==3;}
    int compare(ReleaseVersion other) {
        for(int i=0;i<parts.length;i++){int diff=Long.compare(parts[i],other.parts[i]);if(diff!=0)return diff;}
        return 0;
    }
    static int compare(String a,String b){return new ReleaseVersion(a).compare(new ReleaseVersion(b));}
}
