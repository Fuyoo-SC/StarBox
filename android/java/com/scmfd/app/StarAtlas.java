package com.fuyoo.starbox;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.*;
import android.content.Context;

/** Offline location gazetteer. Parent links group points, they are never route edges. */
final class StarAtlas {
    static final String GAME_BUILD = "5.0.0-LIVE.13486822";
    static final class Place {
        final String id,parent,type,zh,en,declaredSystem;
        final float x,y;
        final boolean structural;
        /** True when the source catalog carried its own Chinese label (not a fallback to name). */
        final boolean hasZh;
        /** Real three-dimensional position in metres when the catalog supplied xyz. */
        final double x3,y3,z3;
        final boolean hasXyz;
        /** x/y-only fallback, used for schematic 3D drawing; never for distance estimates. */
        final boolean hasApproxXyz;
        /** Root-only galaxy-chart position from systemPositions (x/y/z in catalog units). */
        float gx,gy,gz;
        boolean hasGalaxy;
        /** 17.0.6: real body radius (metres), livery colours and surface pattern for celestial looks. */
        final double radius;
        final int color, color2;
        final String pattern;
        final HashSet<String> keys = new HashSet<>();
        /** R9 perf: normalized names computed once at load time (never re-normalized in hot paths). */
        final String nzh, nen;
        String path,pathZh,system;
        int depth;
        final ArrayList<Place> links = new ArrayList<>();
        final ArrayList<Place> children = new ArrayList<>();
        Place(JSONObject n) {
            structural=n!=null&&n.optBoolean("structural",false);
            id=value(n,"id"); parent=value(n,"parent");type=value(n,"type");
            String name=value(n,"name");declaredSystem=value(n,"system");
            String rawZh=value(n,"zh");
            hasZh=!rawZh.isEmpty();
            zh=hasZh?rawZh:name;
            en=value(n,"en").isEmpty()?name:value(n,"en");
            nzh=normalize(zh); nen=normalize(en);
            if (id.isEmpty()||type.isEmpty()||zh.isEmpty()&&en.isEmpty())throw invalid("地点名称或编号缺失");
            double rad=n.optDouble("radius",0);
            radius=Double.isFinite(rad)&&rad>0?rad:0;
            color=hexColor(n.optString("color",""),0);
            color2=hexColor(n.optString("color2",""),0);
            pattern=value(n,"pattern");
            if (n.isNull("x") && n.isNull("y")) {
                if(Boolean.TRUE.equals(n.opt("positionKnown")))throw invalid("地点坐标标识不符");
                x=y=Float.NaN;
            } else {
                Object rawX=n.opt("x"),rawY=n.opt("y");
                if(!(rawX instanceof Number)||!(rawY instanceof Number)||Boolean.FALSE.equals(n.opt("positionKnown")))
                    throw invalid("地点坐标格式错误");
                double px=((Number)rawX).doubleValue(),py=((Number)rawY).doubleValue();
                if(!(px>=0&&px<=1&&py>=0&&py<=1))throw invalid("示意位置超出范围");
                x=(float)px;y=(float)py;
            }
            add(name);add(zh);add(en);add(id);
            JSONArray list=n.optJSONArray("aliases");
            if(list!=null)for(int k=0;k<list.length();k++)if(list.opt(k) instanceof String)add(list.optString(k));
            // xyz is optional: use it when present, otherwise derive a schematic point from x/y.
            boolean okXyz=false;double ax=0,ay=0,az=0;
            JSONArray xyz=n.optJSONArray("xyz");
            if(xyz!=null&&xyz.length()>=2&&xyz.opt(0) instanceof Number&&xyz.opt(1) instanceof Number) {
                double px=((Number)xyz.opt(0)).doubleValue(),py=((Number)xyz.opt(1)).doubleValue();
                double pz=xyz.length()>2&&xyz.opt(2) instanceof Number?((Number)xyz.opt(2)).doubleValue():0;
                if(Double.isFinite(px)&&Double.isFinite(py)&&Double.isFinite(pz)) {
                    okXyz=true;ax=px;ay=py;az=pz;
                }
            }
            if(!okXyz&&plotted()){ax=(x-.5)*1e9;ay=(y-.5)*1e9;az=0;}
            hasXyz=okXyz;hasApproxXyz=!okXyz&&plotted();
            x3=ax;y3=ay;z3=az;
        }
        void add(String s){String key=normalize(s);if(!key.isEmpty())keys.add(key);}
        boolean plotted(){return Float.isFinite(x)&&Float.isFinite(y);}
        String name(){return ("zh".equals(Lang.code())&&!zh.isEmpty()||en.isEmpty())?zh:en;}
    }
    final LinkedHashMap<String,Place> places=new LinkedHashMap<>();
    final HashMap<String,List<Place>> aliases=new HashMap<>();
    final ArrayList<Place> roots=new ArrayList<>(), list=new ArrayList<>();
    /** systemPositions, keyed by normalized system name; relative layout units, not metres. */
    final HashMap<String,double[]> systemPositions=new HashMap<>();
    /** R8: optional per-system display rotation in degrees clockwise (systemRotations or Pyro fallback). */
    final HashMap<String,Float> systemRotations=new HashMap<>();
    final HashMap<String,String> sources=new HashMap<>();
    final String source,license,version,gameVersion,until;
    final long expires;
    static IllegalArgumentException invalid(String why){return new IllegalArgumentException(why);}
    /** R9 perf: characters ignored by the old regex [\s·_./\\-’'()（）\[\]【】<>《》]+. */
    private static boolean isKeyNoise(char c) {
        if (Character.isWhitespace(c)) return true;
        switch (c) {
            case '·': case '_': case '.': case '/': case '\\': case '-': case '\u2019': case '\'':
            case '(': case ')': case '（': case '）': case '[': case ']': case '【': case '】':
            case '<': case '>': case '《': case '》':
                return true;
            default:
                return false;
        }
    }
    static String normalize(String s){
        if(s==null||s.isEmpty())return "";
        // Manual filter replaces Normalizer+regex replaceAll (Normalizer is still needed for NFKC).
        String n=java.text.Normalizer.normalize(s,java.text.Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        StringBuilder b=new StringBuilder(n.length());
        for(int i=0;i<n.length();i++){ char c=n.charAt(i); if(!isKeyNoise(c))b.append(c); }
        return b.toString();
    }
    static String value(JSONObject j,String k) { return j==null||j.isNull(k)?"":j.optString(k,"").trim(); }
    /** #RRGGBB → opaque ARGB int, or {@code fallback} when absent/malformed. */
    static int hexColor(String s,int fallback) {
        if(s==null)return fallback;
        s=s.trim();
        if(s.startsWith("#"))s=s.substring(1);
        if(s.length()!=6)return fallback;
        try {
            int v=Integer.parseInt(s,16);
            return 0xFF000000|v;
        } catch(NumberFormatException bad) { return fallback; }
    }
    private static long date(String iso) {
        if(iso.matches("[0-9]{13}")) return Long.parseLong(iso);
        for(String form:new String[]{"yyyy-MM-dd'T'HH:mm:ss.SSSXXX","yyyy-MM-dd'T'HH:mm:ssXXX","yyyy-MM-dd"}) {
            SimpleDateFormat f=new SimpleDateFormat(form,Locale.US);
            f.setTimeZone(TimeZone.getTimeZone("UTC"));f.setLenient(false);
            java.text.ParsePosition pos=new java.text.ParsePosition(0);
            Date d=f.parse(iso,pos);
            if(d!=null&&pos.getIndex()==iso.length())return d.getTime();
        }
        return 0;
    }
    static StarAtlas load(InputStream input,long now) throws Exception {
        try(InputStream in=input;ByteArrayOutputStream data=new ByteArrayOutputStream()) {
            byte[] buf=new byte[16384];
            int n;
            while((n=in.read(buf))!=-1) {
                if(data.size()+n>16*1024*1024)throw invalid("星图资料超出支持范围");
                data.write(buf,0,n);
            }
            return new StarAtlas(new JSONObject(new String(data.toByteArray(),StandardCharsets.UTF_8)),now);
        }
    }
    StarAtlas(JSONObject j,long now) {
        source=value(j,"source");license=value(j,"license");version=value(j,"version");
        gameVersion=value(j,"gameVersion");until=value(j,"validUntil");expires=date(until);
        if (!Boolean.TRUE.equals(j.opt("authorized")) || source.isEmpty() || license.isEmpty())
            throw invalid("缺少资料来源或分发许可");
        if (j.optInt("schema",0)!=1 || !"2026.12.27-1".equals(version) || !GAME_BUILD.equals(gameVersion))throw invalid("星图资料版本不匹配");
        if (expires<=now)throw invalid("星图资料已过期");
        JSONArray ns=j.optJSONArray("nodes"), es=j.optJSONArray("edges");
        if(ns==null || ns.length()==0 || ns.length()>30000)throw invalid("地点清单缺失或无法校验");
        JSONObject sp=j.optJSONObject("systemPositions");
        if(sp!=null) {
            Iterator<String> it=sp.keys();
            while(it.hasNext()) {
                String key=it.next();JSONObject o=sp.optJSONObject(key);
                if(o==null)continue;
                double px=o.optDouble("x",Double.NaN),py=o.optDouble("y",Double.NaN);
                double pz=o.optDouble("z",0);
                if(Double.isFinite(px)&&Double.isFinite(py)&&Double.isFinite(pz))
                    systemPositions.put(normalize(key),new double[]{px,py,pz});
            }
        }
        // R8: per-system rotation (degrees clockwise). Accept object map {system: degrees} or an
        // array of {system|name|id, degrees|rotation|deg}; absent → fixed fallbacks below.
        Object sro=j.opt("systemRotations");
        try {
            if(sro instanceof JSONObject) {
                JSONObject so=(JSONObject)sro;
                Iterator<String> it=so.keys();
                while(it.hasNext()) {
                    String key=it.next(); float deg=rotationValue(so.opt(key));
                    if(Float.isFinite(deg)) systemRotations.put(normalize(key),deg);
                }
            } else if(sro instanceof JSONArray) {
                JSONArray sa=(JSONArray)sro;
                for(int i=0;i<sa.length();i++) {
                    JSONObject o=sa.optJSONObject(i); if(o==null)continue;
                    String key=value(o,"system"); if(key.isEmpty())key=value(o,"name"); if(key.isEmpty())key=value(o,"id");
                    float deg=rotationValue(o.has("degrees")?o.opt("degrees"):o.has("rotation")?o.opt("rotation"):o.opt("deg"));
                    if(!key.isEmpty()&&Float.isFinite(deg)) systemRotations.put(normalize(key),deg);
                }
            }
        } catch (Throwable ignored) {}
        for(int i=0;i<ns.length();i++) {
            Place p=new Place(ns.optJSONObject(i));
            if(places.put(p.id,p)!=null)throw invalid("重复地点编号");
            if(p.structural)continue;
            list.add(p);
            if(p.parent.isEmpty())roots.add(p);
            for(String key:p.keys) {
                List<Place> matches=aliases.get(key);
                if(matches==null){matches=new ArrayList<>();aliases.put(key,matches);}
                matches.add(p);
            }
        }
        for(Place p:places.values()) {
            Place a=p; StringBuilder path=new StringBuilder(),zhPath=new StringBuilder();
            while(!a.parent.isEmpty()) {
                a=places.get(a.parent);
                if(a==null || ++p.depth>30 || a==p)throw invalid("地点层级缺失或循环");
                path.insert(0,a.name()+"  /  ");
                zhPath.insert(0,a.zh+"  /  ");
            }
            if(!p.declaredSystem.isEmpty()&&!a.keys.contains(normalize(p.declaredSystem)))throw invalid("地点所属星系不符");
            p.system=a.id;p.path=path.append(p.name()).toString();
            p.pathZh=zhPath.append(p.zh).toString();
        }
        for(Place p:list) {
            if(p.parent.isEmpty())continue;
            Place par=places.get(p.parent);
            if(par!=null)par.children.add(p);
        }
        if(roots.isEmpty())throw invalid("缺少星系");
        // Galaxy overview: single source of truth is systemPositions when available. Missing entries
        // fall back to the normalized x/y chart positions so mixed catalogs still draw sensibly.
        double minX=Double.POSITIVE_INFINITY,maxX=Double.NEGATIVE_INFINITY;
        double minY=Double.POSITIVE_INFINITY,maxY=Double.NEGATIVE_INFINITY;
        boolean any=false;
        for(Place root:roots) {
            double[] pos=null;
            for(String key:root.keys) {
                pos=systemPositions.get(key);
                if(pos!=null)break;
            }
            if(pos==null)pos=systemPositions.get(normalize(root.en));
            if(pos!=null) {
                root.gx=(float)pos[0];root.gy=(float)pos[1];root.gz=(float)pos[2];root.hasGalaxy=true;
                minX=Math.min(minX,root.gx);maxX=Math.max(maxX,root.gx);
                minY=Math.min(minY,root.gy);maxY=Math.max(maxY,root.gy);
                any=true;
            }
        }
        for(Place root:roots) {
            if(root.hasGalaxy)continue;
            if(any && root.plotted()) {
                // root.x/y run left→right and top→bottom; systemPositions.y runs bottom→top.
                root.gx=(float)(minX+root.x*(maxX-minX));
                root.gy=(float)(maxY-root.y*(maxY-minY));
            } else if(root.plotted()) {
                root.gx=root.x;root.gy=root.y;
            }
            root.gz=0;root.hasGalaxy=true;
        }
        Collections.sort(list,(a,b)->Integer.compare(a.depth,b.depth));
        if(es!=null)for(int i=0;i<es.length();i++) {
            JSONObject e=es.optJSONObject(i);
            if(e==null)throw invalid("路线格式错误");
            if(!Boolean.TRUE.equals(e.opt("verified")) || value(e,"source").isEmpty())continue;
            Place from=places.get(value(e,"from")),to=places.get(value(e,"to"));
            if(from==null || to==null || from==to || from.structural || to.structural)throw invalid("路线引用无效地点");
            connect(from,to,value(e,"source"));
            if(Boolean.TRUE.equals(e.opt("bidirectional")))connect(to,from,value(e,"source"));
        }
    }
    void connect(Place a,Place b,String source) {
        if(a.links.contains(b))throw invalid("重复路线");
        a.links.add(b);
        sources.put(a.id+"\n"+b.id,source);
    }
    List<Place> search(String term) {
        String key=normalize(term);
        ArrayList<Place> matches=new ArrayList<>();
        if(aliases.containsKey(key))matches.addAll(aliases.get(key));
        for(Place p:list) {
            for(String k:p.keys)if(!k.equals(key)&&k.contains(key)&&!p.keys.contains(key)){matches.add(p);break;}
        }
        return matches;
    }
    // A leaf with duplicate names is usable only when its parents identify exactly one entry.
    private Place resolveStrict(String[] path,String fallback) {
        String leaf=normalize(path!=null&&path.length>0?path[path.length-1]:fallback);
        List<Place> matches=aliases.get(leaf);
        if(matches==null || matches.isEmpty())return null;
        Place candidate=null;
        for(Place m:matches) {
            Place a=m; boolean ok=true;
            if(path!=null)for(int i=path.length-2;i>=0;i--) {
                String ancestor=normalize(path[i]);
                if(ancestor.isEmpty())continue;
                if(!aliases.containsKey(ancestor)){ok=false;break;}
                do{a=places.get(a.parent);}while(a!=null&&!a.keys.contains(ancestor));
                if(a==null){ok=false;break;}
            }
            if(ok) { if(candidate!=null)return null; candidate=m; }
        }
        return candidate;
    }

    private static float rotationValue(Object v) {
        if (v instanceof Number) return ((Number)v).floatValue();
        if (v instanceof String) {
            String s=((String)v).trim().replace("°","").replace("度","");
            try { return Float.parseFloat(s); } catch (Exception ignored) {}
        }
        return Float.NaN;
    }

    /**
     * R8: display rotation for a system root (degrees clockwise). Uses locations.json
     * `systemRotations` when present; otherwise the agreed fallback rotates Pyro/+派罗 by 90° CW.
     */
    float rotationFor(String systemId) {
        if (systemId == null || systemId.isEmpty()) return 0f;
        Place root=places.get(systemId);
        if (root != null) {
            for (String k : root.keys) { Float f=systemRotations.get(k); if (f!=null) return f; }
            Float f=systemRotations.get(normalize(root.en)); if (f!=null) return f;
            f=systemRotations.get(normalize(root.zh)); if (f!=null) return f;
            String id=normalize(root.en+" "+root.zh+" "+root.id);
            if (id.contains("pyro")||id.contains("派罗")) return 90f;   // R8 fallback: Pyro 90° CW
        }
        return 0f;
    }

    /** Normalize a telemetry place query: strip quotes / bracketed suffixes / extra words. */
    private static String normalizeQuery(String q) {
        if (q == null) return "";
        String s=q.trim().replace("\"","").replace("'","");
        int a=0,b=s.length();
        while(a<b&&isQueryEdge(s.charAt(a)))a++;
        while(b>a&&isQueryEdge(s.charAt(b-1)))b--;
        if(a>0||b<s.length())s=s.substring(a,b);
        return normalize(s);
    }
    /** R9 perf: same set as the old regex edges [\s·/\\>›→-]. */
    private static boolean isQueryEdge(char c) {
        return Character.isWhitespace(c)||c=='·'||c=='/'||c=='\\'||c=='>'||c=='›'||c=='→'||c=='-';
    }

    private static ArrayList<String> queryVariants(String q) {
        ArrayList<String> out=new ArrayList<>();
        String nq=normalizeQuery(q);
        if(nq.isEmpty())return out;
        out.add(nq);
        // "People's Service Station Delta" / "人民联盟空间站 Delta" → also try without descriptor words
        String[] suffixes={"spacestation","station","服务站","空间站","站点","站","service","服务","基地","基地站"};
        for(String suf:suffixes) {
            if(nq.endsWith(suf)&&nq.length()>suf.length()+1) out.add(nq.substring(0,nq.length()-suf.length()));
        }
        // drop a leading system prefix ("nyx", "尼克斯") when the remainder is still meaningful
        for(String pre:new String[]{"nyx","尼克斯","stanton","斯坦顿","pyro","派罗"}) {
            if(nq.startsWith(pre)&&nq.length()>pre.length()+2) out.add(nq.substring(pre.length()));
        }
        // remove parenthetical/bracket content already done by normalize; also split on ">" "/" etc.
        String[] parts=q.split("\\s*(?:/|>|›|→|\\\\|·)\\s*");
        if(parts.length>1) {
            for(int i=parts.length-1;i>=0;i--) {
                String pn=normalizeQuery(parts[i]);
                if(!pn.isEmpty()&&!out.contains(pn)) out.add(pn);
            }
        }
        return out;
    }

    private Place chooseBest(List<Place> cands, String[] path, String query) {
        if(cands==null||cands.isEmpty())return null;
        ArrayList<Place> out=new ArrayList<>(cands);
        if(out.size()>1&&path!=null&&path.length>0) {
            ArrayList<Place> hinted=new ArrayList<>();
            for(Place p:out) {
                // system hint is path[0] (root); parent hints are path[1..len-2]
                Place a=p;
                boolean ok=true;
                for(int i=0;i<path.length-1;i++) {
                    String hint=normalizeQuery(path[i]);
                    if(hint.isEmpty())continue;
                    Place cur=a.parent.isEmpty()?null:places.get(a.parent);
                    boolean found=false; int guard=0;
                    while(cur!=null&&guard++<32) {
                        if(cur.keys.contains(hint)||cur.nzh.equals(hint)||cur.nen.equals(hint)){found=true;break;}
                        cur=cur.parent.isEmpty()?null:places.get(cur.parent);
                    }
                    if(!found){ok=false;break;}
                }
                if(ok)hinted.add(p);
            }
            if(!hinted.isEmpty())out=hinted;
        }
        if(out.size()==1)return out.get(0);
        String nq=normalizeQuery(query);
        boolean stationLike=nq.contains("station")||nq.contains("空间站")||nq.contains("服务站")||nq.contains("outpost")||nq.contains("port");
        // Prefer non-root; for station-like queries prefer facilities; then type priority.
        Place best=null; int bestScore=9999;
        for(Place p:out) {
            int score=p.parent.isEmpty()?40:0;
            if(stationLike&&(p.type.equals("Manmade")||p.type.equals("Manmade_VisibleOnInteraction")))score-=10;
            score+=typePriority(p);
            if(!p.plotted())score+=5;
            if(score<bestScore){bestScore=score;best=p;}
        }
        return best;
    }

    private Place matchQueryExact(String q, String[] path) {
        String nq=normalizeQuery(q);
        if(nq.isEmpty())return null;
        ArrayList<Place> exact=new ArrayList<>();
        List<Place> al=aliases.get(nq);
        if(al!=null)exact.addAll(al);
        for(Place p:list) {
            if(exact.contains(p))continue;
            if(p.nzh.equals(nq)||p.nen.equals(nq)||p.keys.contains(nq))exact.add(p);
        }
        if(!exact.isEmpty())return chooseBest(exact,path,q);
        for(String v:queryVariants(q)) {
            if(v.equals(nq))continue;
            ArrayList<Place> vs=new ArrayList<>();
            List<Place> va=aliases.get(v);
            if(va!=null)vs.addAll(va);
            for(Place p:list) {
                if(vs.contains(p))continue;
                if(p.nzh.equals(v)||p.nen.equals(v)||p.keys.contains(v))vs.add(p);
            }
            if(!vs.isEmpty())return chooseBest(vs,path,q);
        }
        return null;
    }

    private Place matchQueryLoose(String q, String[] path) {
        String nq=normalizeQuery(q);
        if(nq.length()<3)return null;
        ArrayList<Place> cands=new ArrayList<>();
        HashMap<Place,Integer> scores=new HashMap<>();
        for(Place p:list) {
            if(p.structural)continue;
            int best=999;
            for(String k:p.keys) {
                if(k.equals(nq))best=Math.min(best,0);
                else if(k.startsWith(nq)&&nq.length()>=3)best=Math.min(best,1);
                else if(k.contains(nq)&&nq.length()>=4)best=Math.min(best,2);
                else if(nq.contains(k)&&k.length()>=4)best=Math.min(best,3);
            }
            if(best<900){cands.add(p);scores.put(p,best);}
        }
        if(cands.isEmpty())return null;
        int top=999; for(int s:scores.values())top=Math.min(top,s);
        ArrayList<Place> filtered=new ArrayList<>();
        for(Place p:cands)if(scores.get(p)==top)filtered.add(p);
        return chooseBest(filtered,path,q);
    }

    /**
     * R8 telemetry resolver: strict path first, then normalized fallback names / aliases /
     * multi-level fallback (spacing, punctuation, parentheses, "空间站/Station" suffixes, short
     * names like Delta disambiguated by full path). Always prefers the most specific station node.
     */
    Place resolve(String[] path,String fallback) {
        Place strict=resolveStrict(path,fallback);
        if(strict!=null && (path==null||path.length==0||path[path.length-1]==null||normalizeQuery(path[path.length-1]).equals(strict.nzh)||normalizeQuery(path[path.length-1]).equals(strict.nen)||strict.keys.contains(normalizeQuery(fallback)))) {
            // strict path matched the leaf exactly (including system-only); still prefer a more
            // specific station when fallback carries one.
            String fb=normalizeQuery(fallback);
            boolean richer=fb.length()>0 && !strict.keys.contains(fb) && !fb.equals(strict.nzh) && !fb.equals(strict.nen);
            if(!richer) return strict;
        }
        LinkedHashSet<String> queries=new LinkedHashSet<>();
        if(fallback!=null&&!fallback.trim().isEmpty())queries.add(fallback.trim());
        if(path!=null)for(int i=path.length-1;i>=0;i--)if(path[i]!=null&&!path[i].trim().isEmpty())queries.add(path[i].trim());
        if(path!=null&&path.length>1) {
            StringBuilder j=new StringBuilder();
            for(String s:path){if(s==null||s.trim().isEmpty())continue;if(j.length()>0)j.append(" / ");j.append(s.trim());}
            if(j.length()>0)queries.add(j.toString());
        }
        ArrayList<String> ordered=new ArrayList<>(queries);
        final HashMap<String,Integer> qlen=new HashMap<>();
        for(String q:ordered)qlen.put(q,normalizeQuery(q).length());
        Collections.sort(ordered,(a,b)->Integer.compare(qlen.get(b),qlen.get(a)));
        for(String q:ordered) {
            Place m=matchQueryExact(q,path);
            if(m!=null)return m;
        }
        for(String q:ordered) {
            Place m=matchQueryLoose(q,path);
            if(m!=null)return m;
        }
        return strict;
    }
    Place resolveLocation(String[] path,String fallback) { return resolve(path,fallback); }
    List<Place> route(Place start,Place end,long now) {
        if(start==null||end==null||start.structural||end.structural||now>=expires||places.get(start.id)!=start||places.get(end.id)!=end)return Collections.emptyList();
        HashMap<Place,Place> prev=new HashMap<>();
        ArrayDeque<Place> q=new ArrayDeque<>();q.add(start);prev.put(start,null);
        while(!q.isEmpty()) {
            Place p=q.removeFirst();
            if(p==end) {
                ArrayList<Place> result=new ArrayList<>();
                for(;p!=null;p=prev.get(p))result.add(p);
                Collections.reverse(result);return result;
            }
            for(Place to:p.links)if(!prev.containsKey(to)){prev.put(to,p);q.addLast(to);}
        }
        return Collections.emptyList();
    }

    // ---- hierarchy / semantics shared by the native star map -------------------------------------
    Place parentOf(Place p) { return p==null||p.parent.isEmpty()?null:places.get(p.parent); }
    boolean isCelestial(Place p) {
        return p!=null&&("Star".equals(p.type)||"Planet".equals(p.type)||"Moon".equals(p.type));
    }
    /** Major bodies/facilities are labelled at fit zoom and open the 3D focus when tapped. */
    boolean isMajor(Place p) {
        if(p==null)return false;
        switch(p.type) {
            case "Star": case "Planet": case "Moon": case "LandingZone": case "JumpPoint":
            case "Manmade": case "Manmade_VisibleOnInteraction": case "LagrangePoint": case "NavPoint":
                return true;
            default: return false;
        }
    }
    /** Types drawn on the 2D system chart (mirrors the Web star map's DRAW_TYPES set). */
    boolean isSystemDraw(Place p) {
        if(p==null)return false;
        switch(p.type) {
            case "Star": case "Planet": case "Moon": case "JumpPoint": case "Manmade":
            case "Manmade_VisibleOnInteraction": case "LagrangePoint": case "Asteroid_ValidQT":
                return true;
            default: return false;
        }
    }
    /**
     * Conservative type-based guess only: the catalog carries no quantum-drive flag.
     * Star / Planet / Moon / JumpPoint / LagrangePoint / Asteroid_ValidQT and Gateway named
     * facilities are treated as direct QT targets; everything else gets a no-QT final leg.
     */
    boolean isQtDirect(Place p) {
        if(p==null)return false;
        switch(p.type) {
            case "Star": case "Planet": case "Moon": case "JumpPoint": case "LagrangePoint":
            case "Asteroid_ValidQT":
                return true;
            case "Manmade": case "Manmade_VisibleOnInteraction": {
                String s=(p.en+" "+p.zh).toLowerCase(Locale.ROOT);
                return s.contains("gateway")||s.contains("jump gate")||s.contains("跳跃门");
            }
            default: return false;
        }
    }
    Place celestialAncestor(Place p) {
        Place a=p;
        for(int n=0;a!=null&&n<32;n++) {
            if(isCelestial(a))return a;
            a=parentOf(a);
        }
        return null;
    }
    Place qtAncestor(Place p) {
        Place a=p;
        for(int n=0;a!=null&&n<32;n++) {
            if(isQtDirect(a))return a;
            a=parentOf(a);
        }
        return null;
    }
    int typePriority(Place p) {
        if(p==null)return 99;
        switch(p.type) {
            case "Star": return 0;
            case "Planet": return 1;
            case "Moon": return 2;
            case "JumpPoint": case "Manmade": return 3;
            case "Manmade_VisibleOnInteraction": case "LagrangePoint": return 4;
            case "LandingZone": return 5;
            case "Asteroid_ValidQT": return 6;
            case "Outpost": return 7;
            case "Asteroid": case "PointOfInterest": case "NavPoint": return 8;
            default: return 9;
        }
    }
    String systemName(Place p) {
        if(p==null)return "";
        Place root=places.get(p.system);
        return root!=null?root.zh:p.system;
    }

// =====================================================================================
    // R10 shared player position: 5-second telemetry sampling + local-clock QT extrapolation.
    // No guessing / "推测"/"推算位置" fallback: telemetry-only location, freeze on interruption,
    // system-only names never move the marker or draw a fake position.
    // =====================================================================================
    static final int PLAYER_EXACT=0, PLAYER_TRAVEL=1, PLAYER_INTERRUPTED=2, PLAYER_UNKNOWN=4;

    /**
     * 17.0.6-Alpha1261230_8 T13：量子跃迁端点，与星桥成员摘要 {@code ship.quantum.from/to}
     * 契约同构（{system,x,y,z,name}，坐标 = 目录原始 x3/y3/z3 米）。valid=false 表示缺字段，
     * 绘制侧按契约直接跳过（防御：不画残缺历史线）。
     */
    public static final class QtPoint {
        public String system="", name="";
        public double x, y, z;
        public boolean valid=false;
    }

    /**
     * 17.0.6-Alpha1261230_8 T13：一条已结束的跃迁（"跃迁路径线"，本机最多保留前 3 条，最新在前）。
     * interrupted=false 对应契约 state:"arrived"，true 对应 "interrupted"。
     */
    public static final class RouteHop {
        public QtPoint from=new QtPoint(), to=new QtPoint();
        public long at=0L;
        public boolean interrupted=false;
    }

    static final class PlayerState {
        public int state=PLAYER_UNKNOWN;
        public Place place, dest, tripStart;
        public String system="";
        public double wx, wy;
        public boolean hasPos=false;
        public float progress=0f;
        public boolean hasRemaining=false; public double remainingM=-1;
        public String labelZh="位置未知", labelEn="LOCATION UNKNOWN";
        public String rawDest="";
        /** T13：本机前三次跃迁历史（最新在前，≤3 条；来源 = 本地 PlayerTracker 的观测记录）。 */
        public final ArrayList<RouteHop> hops=new ArrayList<>();
    }

    private static final class PlayerTracker {
        String lastExactId=""; double lastExactWx, lastExactWy; String lastExactSystem="";
        boolean trip=false, tripHasStart=false;
        String tripStartId=""; double tripStartWx, tripStartWy; String tripStartSystem="";
        String destId=""; boolean destIsRoot=false; String destRaw="";
        long sampleAt=0, seenSampleAt=-1, prevSampleAt=0;
        float sampleProg=0f, prevProg=0f; boolean hasPrevProg=false;
        double sampleRem=-1; boolean hasSampleRem=false; double prevRem=-1; boolean hasPrevRem=false;
        float sampleEta=-1f; boolean hasSampleEta=false;
        double totalRem=-1; float totalEta=-1f;
        float progRate=0f; boolean hasProgRate=false; double remRate=0; boolean hasRemRate=false;
        double tripWx, tripWy; String tripSystem="";
        boolean frozen=false; double frozenWx, frozenWy; String frozenSystem=""; float frozenProgress=0f;
        String frozenPlaceId="", frozenDestId=""; double frozenRem=-1; boolean hasFrozenRem=false;
        StarAtlas resAtlas; String[] resPath; String resName; Place resPlace; boolean resValid=false;
        /** T13：进行中的跃迁记录 + 已完成历史（最新在前，≤3）。 */
        RouteHop cur; final ArrayList<RouteHop> hops=new ArrayList<>();
    }
    private static final PlayerTracker PT=new PlayerTracker();
    // Telemetry sample boundary. 17.0.6-Alpha1261231_2 #9：位置信息改为每 2 秒重读一次遥测（此前每 5 帧
    // ≈250ms 重读、5 秒兜底）；两次采样之间只跑本地时钟的 QT 外推，不重读遥测。与星桥的星图定位同节奏。
    private static final long TELEMETRY_SAMPLE_MS=2000L;
    private static Snapshot teleSnap; private static StarAtlas teleAtlas; private static long teleAt;

    /**
     * 是否处于量子跃迁过程（用户口径：整个跃迁期间都要算 —— 校准/预热/充能/跃迁中）。
     * 判定基于遥测的量子状态字段（不再要求 qDest 非空、也不看位置变化）：
     * TRAVEL/JUMP/CALIBRAT/SPOOL/ALIGN/ENGAG/CHARG 之外（OFF/IDLE/COOLDOWN/UNSPECIFIED）不算。
     */
    private static boolean qActive(Snapshot s) {
        if(s==null||!s.hasQuantum||s.qState==null)return false;
        String u=s.qState.toUpperCase(Locale.ROOT);
        if(u.startsWith("QUANTUM_TRAVEL_STATE_"))u=u.substring("QUANTUM_TRAVEL_STATE_".length());
        if(u.contains("TRAVEL")||u.contains("JUMP"))return true;
        // 预备阶段（校准/预热/对齐/充能）：ETA/剩余距离为正可佐证确实在跑量子流程。
        if(u.contains("CALIBRAT")||u.contains("SPOOL")||u.contains("ALIGN")||u.contains("ENGAG")||u.contains("CHARG"))
            return (s.hasEta&&s.eta>0f)||s.hasRemainingDistance||(s.qDest!=null&&!s.qDest.trim().isEmpty());
        return false;
    }
    private static boolean hasWorld(Place p){ return p!=null&&p.hasXyz; }
    private static float clampP(float v){ return v<0f?0f:(v>1f?1f:v); }
    private static boolean isSystemRoot(Place p){ return p!=null&&"Star".equals(p.type)&&p.parent.isEmpty(); }

    private static Place resolveDest(StarAtlas a, String raw) {
        if(a==null||raw==null)return null;
        String s=raw.trim();
        if(s.length()>=2&&((s.startsWith("\"")&&s.endsWith("\""))||(s.startsWith("'")&&s.endsWith("'"))))s=s.substring(1,s.length()-1).trim();
        if(s.isEmpty())return null;
        Place p=a.places.get(s); if(p!=null&&hasWorld(p))return p;
        p=a.resolve(null,s); if(p!=null&&hasWorld(p))return p;
        String[] parts=s.split("\\s*(?:/|>|›|→|·)\\s*");
        if(parts.length>1) {
            p=a.resolve(parts,parts[parts.length-1]); if(p!=null&&hasWorld(p))return p;
            for(int i=parts.length-1;i>=0;i--){ p=a.resolve(null,parts[i]); if(p!=null&&hasWorld(p))return p; }
        }
        return null;
    }

    private static void acceptExact(PlayerTracker T, Place p) {
        if(p==null||!hasWorld(p))return;
        T.lastExactId=p.id; T.lastExactWx=p.x3; T.lastExactWy=p.y3; T.lastExactSystem=p.system;
    }

    private static PlayerState exactState(PlayerState o, Place p) {
        o.state=PLAYER_EXACT; o.place=p; o.system=p.system; o.wx=p.x3; o.wy=p.y3; o.hasPos=true; o.progress=1f;
        o.hasRemaining=false; o.remainingM=-1;
        o.labelZh=p.zh; o.labelEn=p.en; o.rawDest="";
        return o;
    }

    private static PlayerState interruptedState(PlayerState o, StarAtlas a, PlayerTracker T, Snapshot f) {
        Place fs=T.tripStartId.isEmpty()?null:a.places.get(T.tripStartId);
        Place fd=T.frozenDestId.isEmpty()?null:a.places.get(T.frozenDestId);
        o.state=PLAYER_INTERRUPTED; o.place=fs; o.dest=fd; o.tripStart=fs; o.system=T.frozenSystem;
        o.wx=T.frozenWx; o.wy=T.frozenWy; o.hasPos=true; o.progress=T.frozenProgress;
        o.hasRemaining=T.hasFrozenRem; o.remainingM=T.frozenRem;
        o.rawDest=(f==null||f.qDest==null)?"":f.qDest;
        String dz=fd!=null?fd.zh:(o.rawDest==null?"":o.rawDest); String de=fd!=null?fd.en:(o.rawDest==null?"":o.rawDest);
        o.labelZh="跃迁中断"+(dz.isEmpty()?"":" → "+dz);
        o.labelEn="QUANTUM INTERRUPTED"+(de.isEmpty()?"":" → "+de);
        return o;
    }

    /**
     * 17.0.6-Alpha1261231_2 #10：星桥 route 定位（frame.starboxMap，kind=route：wx/wy/wz = 跃迁线上的米制坐标，
     * nodeId/name = 目的地，routeState = travel | interrupted，progress / remainingM）→ 本机状态。
     * 合成的 Place 不进目录索引，只用于画标记 / 算距离。
     */
    private static PlayerState routeState(PlayerState o, StarAtlas a, JSONObject fix) {
        if(a==null||fix==null)return null;
        try {
            QtPoint p=new QtPoint();
            p.x=fix.optDouble("wx",Double.NaN);p.y=fix.optDouble("wy",Double.NaN);p.z=fix.optDouble("wz",Double.NaN);
            p.system=a.systemIdOf(fix.optString("system",""));p.name=fix.optString("name","");
            p.valid=!p.system.isEmpty()&&!Double.isNaN(p.x)&&!Double.isNaN(p.y)&&!Double.isNaN(p.z);
            Place at=a.qtPlace(p);
            if(at==null)return null;
            Place dest=a.places.get(fix.optString("nodeId",""));
            boolean interrupted="interrupted".equals(fix.optString("routeState",""));
            o.state=interrupted?PLAYER_INTERRUPTED:PLAYER_TRAVEL;
            o.place=at;o.tripStart=at;o.dest=dest;o.system=at.system;o.wx=at.x3;o.wy=at.y3;o.hasPos=true;
            o.progress=(float)fix.optDouble("progress",0);
            double rem=fix.optDouble("remainingM",-1);o.hasRemaining=rem>=0;o.remainingM=rem;
            String dz=dest!=null?dest.zh:(p.name==null||p.name.isEmpty()?"目标":p.name);
            String de=dest!=null?dest.en:(p.name==null||p.name.isEmpty()?"DESTINATION":p.name);
            o.labelZh=interrupted?"跃迁中断 → "+dz:"跃迁中 → "+dz;
            o.labelEn=interrupted?"QUANTUM INTERRUPTED → "+de:"QUANTUM TRAVEL → "+de;
            o.rawDest="";
            return o;
        } catch(Throwable t){ return null; }
    }

    private static Place[] crossGate(StarAtlas a, String fromSys, String toSys) {
        if(a==null||fromSys==null||toSys==null||fromSys.equals(toSys))return null;
        for(Place x:a.list) {
            if(!x.system.equals(fromSys)||!hasWorld(x))continue;
            for(Place y:x.links) if(y.system.equals(toSys)&&hasWorld(y))return new Place[]{x,y};
        }
        return null;
    }

    /** T13：由目录节点/原始坐标构造跃迁端点（name 取中文名，缺中文名取英文）。 */
    private static QtPoint qtPointOf(StarAtlas a, String placeId, String system, double x, double y) {
        QtPoint p=new QtPoint();
        p.system=system==null?"":system; p.x=x; p.y=y; p.z=0;
        Place pl=(placeId==null||placeId.isEmpty())?null:a.places.get(placeId);
        p.name=pl==null?"":(pl.zh==null||pl.zh.isEmpty()?pl.en:pl.zh);
        p.valid=!p.system.isEmpty();
        return p;
    }

    /**
     * 17.0.6-Alpha1261230_8 T11：由契约端点 QtPoint（{system,x,y,z,name}）合成绘制用 Place——
     * 不进 places/list/roots 索引，只作为 planRoute 的起终点。type 取 Asteroid_ValidQT 使
     * qtAncestor 直接命中自身（原始坐标即量子锚点），跨系时门路径仍由目录 gate 扫描提供；
     * system 为契约星系 id（与 places 键一致，回填逻辑跳过构造期）。失败返回 null（调用侧回退）。
     */
    static Place qtPlaceOf(QtPoint p) {
        if(p==null||!p.valid) return null;
        try {
            String nm=(p.name==null||p.name.isEmpty())?"跃迁端点":p.name;
            JSONObject n=new JSONObject();
            n.put("id","qt@"+p.system+"@"+(long)p.x+"@"+(long)p.y);
            n.put("type","Asteroid_ValidQT");
            n.put("name",nm);
            n.put("system",p.system);
            // 17.0.6-Alpha1261231_1 #14：安卓 org.json 的 put(String,Object) 不包装原始数组，之前
            // put("xyz", new double[]{…}) 让 Place 构造里 optJSONArray("xyz") 取到 null，合成端点
            // hasXyz=false，本机 / 成员的实时跃迁线整条被跳过（跃迁中却没有蓝线）。改用 JSONArray。
            JSONArray xyz=new JSONArray();xyz.put(p.x);xyz.put(p.y);xyz.put(p.z);
            n.put("xyz",xyz);
            Place pl=new Place(n);
            if(!pl.hasXyz)throw new IllegalStateException("qt endpoint without xyz");
            pl.system=p.system;
            return pl;
        } catch(Throwable t){ return null; }
    }

    /**
     * 17.0.6-Alpha1261231_1 #14：契约（quantum.from/to、routeHistory）里的 system 是星系「名字」（星桥
     * map-locator nodePoint 给的是 locations.json 的 system 字段），而地图内部 Place.system 一律是星系根节点
     * id。之前直接拿名字去和 systemId 比、去 places 里取，全部不命中 —— 本机 / 成员的实时跃迁线和
     * 跃迁路径线在真遥测下一条都画不出来（mock 成员走目录节点所以能画）。这里把名字 / id / 别名统一换算成根 id。
     */
    String systemIdOf(String nameOrId) {
        if(nameOrId==null)return "";
        String s=nameOrId.trim(); if(s.isEmpty())return "";
        Place byId=places.get(s); if(byId!=null)return byId.system;
        List<Place> hits=aliases.get(normalize(s));
        if(hits!=null)for(Place h:hits){ if(h.parent.isEmpty())return h.id; }
        if(hits!=null&&!hits.isEmpty())return hits.get(0).system;
        return s;
    }

    /** 契约端点 → 带 xyz 的 Place，且 system 已换算为星系根 id（见 systemIdOf）。 */
    Place qtPlace(QtPoint p) {
        Place pl=qtPlaceOf(p); if(pl==null)return null;
        String id=systemIdOf(p.system);
        if(!id.isEmpty())pl.system=id;
        return pl;
    }

    /**
     * 17.0.6-Alpha1261230_8 T13：星图 mock 专用 —— 直接替换本地历史跃迁（仅 adb 调试注入，
     * 正常启动不会触发）。解析侧见 StarMap.parseQtPoint/parseRouteHop（与星桥契约同构）。
     */
    static synchronized void injectMockHops(List<RouteHop> list) {
        PT.hops.clear();
        if(list==null)return;
        for(RouteHop h:list) { if(h!=null) PT.hops.add(h); if(PT.hops.size()>=3)break; }
    }

    /** Evaluate the sampled QT trip at local time {@code at} (progress + remaining distance + position). */
    private static void evalTrip(StarAtlas a, PlayerTracker T, long at, PlayerState o) {
        double el=Math.max(0.0,(at-T.sampleAt)/1000.0);
        float prog=T.sampleProg;
        if(T.totalEta>0f&&T.hasSampleEta)
            prog=clampP(1f-Math.max(0f,(float)(T.sampleEta-el))/T.totalEta);
        if(T.hasProgRate)prog=clampP(T.sampleProg+T.progRate*(float)el);
        double rem=-1;
        if(T.hasSampleRem){
            rem=T.sampleRem;
            if(T.hasRemRate)rem=Math.max(0.0,rem+T.remRate*el);
            else if(T.totalRem>0)rem=Math.max(0.0,T.totalRem*(1.0-prog));
        }else if(T.totalRem>0)rem=Math.max(0.0,T.totalRem*(1.0-prog));
        Place dest=T.destId.isEmpty()?null:a.places.get(T.destId);
        if(dest!=null&&isSystemRoot(dest))dest=null; // system-only dest: never invent an arrival point
        Place startPlace=T.tripStartId.isEmpty()?null:a.places.get(T.tripStartId);
        o.state=PLAYER_TRAVEL; o.place=startPlace; o.dest=dest; o.tripStart=startPlace;
        o.progress=prog; o.hasRemaining=rem>=0; o.remainingM=rem;
        if(T.tripHasStart){
            double sx=T.tripStartWx,sy=T.tripStartWy,wx=sx,wy=sy; String ss=T.tripStartSystem,sys=ss;
            if(dest!=null&&hasWorld(dest)){
                String ds=dest.system;
                if(ss.equals(ds)){sys=ds;wx=sx+(dest.x3-sx)*prog;wy=sy+(dest.y3-sy)*prog;}
                else{
                    Place[] gate=crossGate(a,ss,ds);
                    if(gate==null){wx=sx;wy=sy;sys=ss;} // no gate: hold the last known position, no guessing
                    else{
                        Place ga=gate[0],gb=gate[1];
                        if(prog<.5f){float lp=clampP(prog*2f);sys=ss;wx=sx+(ga.x3-sx)*lp;wy=sy+(ga.y3-sy)*lp;}
                        else{float lp=clampP((prog-.5f)*2f);sys=ds;wx=gb.x3+(dest.x3-gb.x3)*lp;wy=gb.y3+(dest.y3-gb.y3)*lp;}
                    }
                }
            }
            o.system=sys;o.wx=wx;o.wy=wy;o.hasPos=true;
            T.tripWx=wx;T.tripWy=wy;T.tripSystem=sys;
        }else{o.system="";o.wx=0;o.wy=0;o.hasPos=false;}
        String rz=T.destRaw==null?"":T.destRaw.trim();
        String dz=dest!=null?dest.zh:(rz.isEmpty()?"目标":rz);
        String de=dest!=null?dest.en:(rz.isEmpty()?"DESTINATION":rz);
        o.labelZh="跃迁中 → "+dz; o.labelEn="QUANTUM TRAVEL → "+de;
        o.rawDest=rz;
    }

    /**
     * R10: shared player position, sampling the telemetry snapshot every ~5 frames (≈250 ms)
     * plus a 5 s hard ceiling; between samples the QT position/distance is extrapolated from the
     * sampled progress/remaining/ETA on the local clock.
     *  - exact non-star location -> EXACT; system-only name -> keep last position (or unknown);
     *  - QT active -> TRAVEL; QT ended -> INTERRUPTED frozen at the last QT progress point
     *    until a later precise location arrives; never emits "推测/估算" positions.
     */
    static synchronized PlayerState trackPlayer(StarAtlas a, Snapshot f, long now, boolean live) {
        if(a==null||f==null||!live||!f.hasFrame){
            PlayerState o=new PlayerState();
            if(a==null||f==null||!live||!f.hasFrame)return o;
        }
        // 每 2 秒重读一次遥测（#9），采样之间不重读。
        if(teleAtlas!=a||teleSnap==null||now<teleAt||now-teleAt>=TELEMETRY_SAMPLE_MS){
            teleAtlas=a;teleSnap=f;teleAt=now;
        }
        boolean fresh=teleAt!=PT.seenSampleAt;
        PlayerState o=trackPlayerCompute(a,teleSnap,now,teleAt,fresh);
        o.hops.clear(); o.hops.addAll(PT.hops);   // T13：透出前三次跃迁历史（最新在前，≤3）
        return o;
    }

    private static PlayerState trackPlayerCompute(StarAtlas a, Snapshot f, long now, long sampleTime, boolean fresh) {
        if (a != null) cachedAtlas = a;
        PlayerState o=new PlayerState();
        if(f!=null&&f.qDest!=null)o.rawDest=f.qDest;
        if(a==null||f==null)return o;
        Place resolved;
        // 17.0.6: StarBridge resolves the 5-second map fix once for both platforms.
        if (f.starboxMap != null && "exact".equals(f.starboxMap.optString("kind", ""))) {
            String nid = f.starboxMap.optString("nodeId", "");
            Place fb = nid.isEmpty() ? null : a.places.get(nid);
            if (fb != null && hasWorld(fb) && !isSystemRoot(fb)) {
                resolved = fb;
                PT.resAtlas = a; PT.resPath = f.locationPath == null ? null : f.locationPath.clone();
                PT.resName = f.locName; PT.resPlace = resolved; PT.resValid = true;
            }
        }
        if (PT.resValid && PT.resAtlas==a && java.util.Arrays.equals(PT.resPath,f.locationPath)
                && (PT.resName==null?f.locName==null:PT.resName.equals(f.locName))) {
            resolved=PT.resPlace;
        } else {
            resolved=a.resolveLocation(f.locationPath,f.locName);
            PT.resAtlas=a; PT.resPath=f.locationPath==null?null:f.locationPath.clone();
            PT.resName=f.locName; PT.resPlace=resolved; PT.resValid=true;
        }
        boolean exactSpec=hasWorld(resolved)&&!isSystemRoot(resolved);
        boolean active=qActive(f);
        if(active) {
            if(!PT.trip) {
                PT.trip=true; PT.tripHasStart=false; PT.hasProgRate=false; PT.hasRemRate=false;
                PT.hasPrevProg=false; PT.hasPrevRem=false; PT.prevSampleAt=0; PT.seenSampleAt=sampleTime;
                PT.sampleAt=sampleTime;
                double sx=0,sy=0;String ss="";String startId="";boolean hasStart=false;
                Place startPlace=null;
                // Prefer the frozen interruption point while telemetry still reports its origin;
                // otherwise the exact telemetry location is the new jump's origin.
                if(PT.frozen&&!PT.frozenSystem.isEmpty()&&(!exactSpec||resolved.id.equals(PT.frozenPlaceId))){
                    sx=PT.frozenWx;sy=PT.frozenWy;ss=PT.frozenSystem;hasStart=true;startId=PT.frozenPlaceId;
                }else if(exactSpec){
                    sx=resolved.x3;sy=resolved.y3;ss=resolved.system;hasStart=true;startId=resolved.id;startPlace=resolved;
                }else if(!PT.lastExactId.isEmpty()&&hasWorld(a.places.get(PT.lastExactId))){
                    Place le=a.places.get(PT.lastExactId);sx=le.x3;sy=le.y3;ss=le.system;hasStart=true;startId=le.id;startPlace=le;
                }else if(resolved!=null&&hasWorld(resolved)&&resolved.system!=null&&!resolved.system.isEmpty()){
                    // Telemetry only names the current system during QT: use that system root as
                    // a coarse start anchor so the player marker / distance / locate stay usable.
                    sx=resolved.x3;sy=resolved.y3;ss=resolved.system;hasStart=true;startId=resolved.id;startPlace=resolved;
                }
                if(startPlace==null&&!startId.isEmpty())startPlace=a.places.get(startId);
                PT.tripHasStart=hasStart;PT.tripStartId=startId;PT.tripStartWx=sx;PT.tripStartWy=sy;PT.tripStartSystem=ss;
                Place dest=resolveDest(a,f.qDest);
                PT.destId=dest==null?"":dest.id; PT.destIsRoot=dest!=null&&isSystemRoot(dest);
                PT.destRaw=f.qDest==null?"":f.qDest.trim();
                // T13：跃迁开始 → 记录本次"跃迁路径线"（from = 真实出发点，to = 目的地）；
                // 目的地未解析成目录节点时不落 to（valid=false，绘制侧按契约跳过）。
                RouteHop nh=new RouteHop();
                nh.from=qtPointOf(a,PT.tripStartId,ss,sx,sy);
                if(dest!=null&&hasWorld(dest)) nh.to=qtPointOf(a,dest.id,dest.system,dest.x3,dest.y3);
                nh.at=sampleTime;
                PT.cur=nh;
                double rem=f.hasRemainingDistance&&f.remainingDistanceM>=0?f.remainingDistanceM:-1;
                float eta=f.hasEta&&f.eta>=0?f.eta:-1f;
                PT.totalRem=rem>=0?rem:-1; PT.totalEta=eta>=0?eta:-1f;
                PT.sampleProg=0f;PT.sampleRem=rem;PT.hasSampleRem=rem>=0;PT.sampleEta=eta;PT.hasSampleEta=eta>=0;
                PT.prevProg=0f;PT.prevRem=rem;PT.hasPrevRem=false;
                PT.frozen=false;
                // 17.0.6-Alpha1261231_2 #10：开始帧按当前进度直接返回。之前这里掉进下面的「跃迁结束」结算块，
                // 之后每帧都「初始化 → 结算」：整段跃迁本机都显示「跃迁中断」停在出发点（层级只剩星系名时出发点
                // 退到恒星 = 坐标原点），还往历史里塞中断线 —— 这就是「跃迁中被定位到恒星上」。
                evalTrip(a,PT,now,o);
                return o;
            }
            if(fresh) {
            // 17.0.6：跃迁判定放宽到校准/预热阶段后，目的地可能比状态迟到 —— 每次采样时补齐
            // （同时回填本条历史线的 to 端点），避免 to 永远缺失导致历史线画不出。
            if(PT.destId.isEmpty()&&f.qDest!=null&&!f.qDest.trim().isEmpty()) {
                Place dest=resolveDest(a,f.qDest);
                if(dest!=null) {
                    PT.destId=dest.id; PT.destIsRoot=isSystemRoot(dest); PT.destRaw=f.qDest.trim();
                    if(PT.cur!=null&&!PT.cur.to.valid&&hasWorld(dest))
                        PT.cur.to=qtPointOf(a,dest.id,dest.system,dest.x3,dest.y3);
                }
            }
            double rem=f.hasRemainingDistance&&f.remainingDistanceM>=0?f.remainingDistanceM:-1;
            float eta=f.hasEta&&f.eta>=0?f.eta:-1f;
                if(rem>=0&&(PT.totalRem<=0||rem>PT.totalRem))PT.totalRem=rem;
                if(eta>=0&&(PT.totalEta<=0||eta>PT.totalEta))PT.totalEta=eta;
                float prog=0f;
                if(rem>=0&&PT.totalRem>0)prog=clampP((float)(1.0-rem/PT.totalRem));
                else if(eta>=0&&PT.totalEta>0)prog=clampP(1f-eta/PT.totalEta);
                if(PT.prevSampleAt>0){
                    double dt=(sampleTime-PT.prevSampleAt)/1000.0;
                    if(dt>0.001){
                        if(PT.hasPrevProg){PT.progRate=Math.max(-2f,Math.min(2f,(float)((prog-PT.prevProg)/dt)));PT.hasProgRate=true;}
                        if(rem>=0&&PT.hasPrevRem){PT.remRate=Math.min(0.0,(rem-PT.prevRem)/dt);PT.hasRemRate=true;}
                    }
                }
                PT.prevSampleAt=sampleTime;PT.prevProg=prog;PT.hasPrevProg=true;
                if(rem>=0){PT.prevRem=rem;PT.hasPrevRem=true;}
                PT.sampleProg=prog;PT.sampleRem=rem;PT.hasSampleRem=rem>=0;
                PT.sampleEta=eta;PT.hasSampleEta=eta>=0;PT.sampleAt=sampleTime;PT.seenSampleAt=sampleTime;
            }
            // 跃迁中的每一帧都按本地时钟外推（采样之间的进度 / 剩余距离），绝不落到下面的结算块
            evalTrip(a,PT,now,o);
            return o;
        }
        // Not in QT: freeze at the last QT progress point evaluated at the sample boundary.
        if(PT.trip) {
            long stopAt=Math.min(now,sampleTime);
            // T13：跃迁结束 → 结算这条"跃迁路径线"（到达 = 目的地与当前精确定位一致；否则 = 中断），
            // 压入历史头部并裁剪到 3 条（最新在前）。跨系目的地按"已落到目的星系"判定为到达。
            if(PT.cur!=null) {
                boolean arrived=false;
                Place dpl=PT.destId.isEmpty()?null:a.places.get(PT.destId);
                if(dpl!=null&&resolved!=null) {
                    if(PT.destIsRoot) arrived=dpl.id.equals(resolved.system);
                    else arrived=dpl.id.equals(resolved.id);
                }
                // 17.0.6-Alpha1261231_2 #12：与星桥同口径 —— 层级常常滞后于到达，最后采样进度 ≥ 98%
                // 或剩余距离 ≤ 50km 也算正常到达，不再把每次到达都记成「中断」。
                if(!arrived&&PT.hasSampleRem&&PT.sampleRem>=0&&PT.sampleRem<=50000)arrived=true;
                if(!arrived&&PT.sampleProg>=0.98f)arrived=true;
                PT.cur.at=stopAt; PT.cur.interrupted=!arrived;
                PT.hops.add(0,PT.cur);
                while(PT.hops.size()>3) PT.hops.remove(PT.hops.size()-1);
                PT.cur=null;
            }
            PT.trip=false;
            PlayerState tmp=new PlayerState();
            evalTrip(a,PT,stopAt,tmp);
            if(tmp.hasPos){
                PT.frozen=true;PT.frozenWx=tmp.wx;PT.frozenWy=tmp.wy;PT.frozenSystem=tmp.system;
                PT.frozenProgress=tmp.progress;PT.frozenPlaceId=PT.tripStartId;PT.frozenDestId=PT.destId;
                PT.hasFrozenRem=tmp.hasRemaining;PT.frozenRem=tmp.remainingM;
            }else{PT.frozen=false;}
        }
        if(PT.frozen) {
            if(exactSpec&&!resolved.id.equals(PT.frozenPlaceId)) { PT.frozen=false;acceptExact(PT,resolved);return exactState(o,resolved); }
            return interruptedState(o,a,PT,f);
        }
        // 17.0.6-Alpha1261231_2 #10：本地跟踪器没有冻结点时（如跃迁中途才连上、或开始时层级只剩星系名），
        // 用星桥沿「出发地 → 目的地」按剩余距离推算的位置（途中 / 中断点），不再退到出发点 / 恒星上。
        if(f.starboxMap!=null&&"route".equals(f.starboxMap.optString("kind",""))
                &&!(exactSpec&&resolved.id.equals(f.starboxMap.optString("nodeId","")))) {
            PlayerState rs=routeState(o,a,f.starboxMap);
            if(rs!=null)return rs;
        }
        if(exactSpec) { acceptExact(PT,resolved); return exactState(o,resolved); }
        // System-only name / missing precise telemetry: keep the last precise place, never guess.
        if(!PT.lastExactId.isEmpty()) {
            Place le=a.places.get(PT.lastExactId);
            if(le!=null&&hasWorld(le)) {
                o.state=PLAYER_EXACT;o.place=le;o.system=le.system;o.wx=le.x3;o.wy=le.y3;o.hasPos=true;
                o.labelZh=le.zh;o.labelEn=le.en;return o;
            }
        }
        // 17.0.6 用户口径（修复「玩家被错定位到中心恒星」）：只有星系名的遥测不再把玩家标记
        // 吸附到星系根恒星 —— 宁可不画标记（hasPos=false，星动栏另行显示"位置未知"），
        // 等下一个精确定位到达。星系归属仍通过 resolved.system 记录（总览级定位可用）。
        if(resolved!=null&&resolved.system!=null&&!resolved.system.isEmpty()) {
            o.system=resolved.system;
        }
        return o;
    }

    // ---- R9 public static entry for CockpitView (star bar / squad / waiting pages) ----------
    private static volatile StarAtlas cachedAtlas;
    private static volatile boolean atlasLoading;

    /** Load the atlas once for the shared player tracker (no StarMap/chart instance required). */
    static void ensureAtlas(final Context ctx) {
        if (cachedAtlas != null || atlasLoading || ctx == null) return;
        atlasLoading = true;
        Thread t = new Thread(new Runnable() {
            @Override public void run() {
                try { cachedAtlas = load(ctx.getAssets().open("locations.json"), System.currentTimeMillis()); }
                catch (Throwable ignored) {}
            }
        }, "starmap-player-atlas");
        t.setDaemon(true); t.start();
    }

    /** Static, chart-independent player position (UNKNOWN until the atlas finishes loading). */
    static PlayerState playerStateNow(Snapshot f, long now, boolean live) {
        return trackPlayer(cachedAtlas, f, now, live);
    }

    /** Same as above; starts the one-time atlas load if needed (pass any Context on the main thread). */
    static PlayerState playerStateNow(Context ctx, Snapshot f, long now, boolean live) {
        ensureAtlas(ctx);
        return trackPlayer(cachedAtlas, f, now, live);
    }
}
