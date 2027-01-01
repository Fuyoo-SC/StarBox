package com.fuyoo.starbox;

import java.util.ArrayList;
import java.util.List;

/** Prepare a copy before touching the live slot arrays, including empty leading slots. */
final class ComboDeletion {
    final String id;
    final List<String> affected = new ArrayList<>();
    final String ships, player;
    static ComboDeletion prepare(String id, List<String> saved, String[][] pages, String[] role) {
        if (id == null || !id.startsWith("__macro:") || id.length() <= 8 || !saved.contains(id)) return null;
        return new ComboDeletion(id,pages,role);
    }
    private ComboDeletion(String id, String[][] pages, String[] role) {
        this.id = id;
        StringBuilder csv = new StringBuilder();
        for (int page=0; page<pages.length; page++) for (int slot=0; slot<pages[page].length; slot++) {
            if (page!=0 || slot!=0) csv.append(',');
            String value = pages[page][slot];
            if (id.equals(value)) affected.add("飞船 P"+(page+1)+" · "+(slot+1));
            else if (value != null) csv.append(value);
        }
        ships = csv.toString();
        csv.setLength(0);
        for (int i=0;i<role.length;i++) {
            if (i!=0) csv.append(',');
            if (id.equals(role[i])) affected.add("角色 · "+(i+1));
            else if (role[i]!=null) csv.append(role[i]);
        }
        player = csv.toString();
    }
    interface Save { boolean commit(String ships, String role); }
    boolean apply(String[][] pages, String[] role, Save save) {
        if (!save.commit(ships,player)) return false;
        for (String[] page:pages) for (int i=0;i<page.length;i++) if (id.equals(page[i])) page[i]="";
        for (int i=0;i<role.length;i++) if (id.equals(role[i])) role[i]="";
        return true;
    }
}
