package com.fuyoo.starbox;

import java.util.*;

/**
 * 8 kHz S16LE. Cursor order belongs to the HTTP queue. Stream sequence belongs to a single speaker.
 * The playout clock pulls one frame per speaker, independent of how many polls supplied the frames.
 */
final class RadioMixer {
    static final int SAMPLES=160, BYTES=320, CAPACITY=120, INTERVAL=20;
    static final long PRELOAD=140, REORDER=100, EXPIRE=1600;
    private final String epoch, self;
    private final LinkedHashMap<String,Source> sources=new LinkedHashMap<>();
    private final long[] sum=new long[SAMPLES];
    private int speaker=100;
    private long denied;
    static final class Stats {
        long accepted,played,muted,duplicate,late,overflow,gap,stale;
        int queue,peak;
        Stats copy(){
            Stats out=new Stats();
            out.accepted=accepted;out.played=played;out.muted=muted;out.duplicate=duplicate;out.late=late;
            out.overflow=overflow;out.gap=gap;out.stale=stale;out.queue=queue;out.peak=peak;return out;
        }
    }
    private static final class Frame {
        final long arrived;
        final byte[] bytes;
        Frame(long time,byte[] data){arrived=time;bytes=data;}
    }
    private static final class Segment {
        final String stream;
        final TreeMap<Long,Frame> packets=new TreeMap<>();
        long next=-1,ready,gapSince=-1,lastPlayed=-1;
        Segment(String id,long now){stream=id;ready=now+PRELOAD;}
    }
    private static final class Source {
        final Stats stats=new Stats();
        final ArrayDeque<Segment> segments=new ArrayDeque<>();
        final LinkedHashSet<String> retired=new LinkedHashSet<>();
        long lastStamp;
        int volume=100;
        boolean muted;
        boolean put(String id,long seq,long at,byte[] pcm,long now) {
            Segment tail=segments.peekLast();
            if(tail==null || !tail.stream.equals(id)) {
                if(retired.contains(id)||at<lastStamp){stats.late++;return false;}
                if(tail!=null){
                    retired.add(tail.stream);
                    if(retired.size()>128)retired.remove(retired.iterator().next());
                    if(tail.packets.isEmpty())segments.removeLast();
                }
                tail=new Segment(id,now);segments.addLast(tail);
            }
            if(seq<tail.next||tail.packets.containsKey(seq)){stats.duplicate++;return false;}
            if(tail.packets.isEmpty()&&tail.lastPlayed>=0&&now-tail.lastPlayed>PRELOAD)tail.ready=now+PRELOAD;
            tail.packets.put(seq,new Frame(now,pcm));
            lastStamp=Math.max(lastStamp,at);stats.accepted++;stats.queue++;
            if(stats.queue>CAPACITY) {
                Segment first=segments.getFirst();
                first.next=first.packets.pollFirstEntry().getKey()+1;
                stats.queue--;stats.overflow++;
                if(first.packets.isEmpty()&&segments.size()>1)segments.removeFirst();
            }
            stats.peak=Math.max(stats.peak,stats.queue);return true;
        }
        byte[] take(long now){
            while(!segments.isEmpty()){
                Segment s=segments.getFirst();
                if(s.packets.isEmpty()) {
                    if(segments.size()==1)return null;
                    segments.removeFirst();continue;
                }
                if(now<s.ready)return null;
                Map.Entry<Long,Frame> first=s.packets.firstEntry();
                long key=first.getKey();
                if(now-first.getValue().arrived>EXPIRE){
                    s.packets.pollFirstEntry();s.next=key+1;stats.queue--;stats.stale++;continue;
                }
                if(s.next>=0&&key>s.next){
                    if(s.gapSince<0)s.gapSince=now;
                    if(now-s.gapSince<REORDER&&s.packets.size()<32)return null;
                    stats.gap+=key-s.next;
                }
                Frame frame=s.packets.pollFirstEntry().getValue();
                s.lastPlayed=now;s.next=key+1;s.gapSince=-1;stats.queue--;stats.played++;
                if(muted||volume==0){stats.muted++;return null;}
                return frame.bytes;
            }
            return null;
        }
    }
    RadioMixer(String epoch,String self){this.epoch=epoch;this.self=self;}
    static int level(int n){return Math.max(0,Math.min(200,n));}
    synchronized void members(Collection<String> ids){
        sources.keySet().retainAll(ids);
        for(String id:ids)if(id!=null&&!id.isEmpty()&&!id.equals(self)&&!sources.containsKey(id)&&sources.size()<7)sources.put(id,new Source());
    }
    synchronized void volume(String id,int value,boolean mute){
        Source source=sources.get(id);
        if(source!=null){source.volume=level(value);source.muted=mute;}
    }
    synchronized void master(int value){speaker=level(value);}
    synchronized boolean accept(String room,String from,String stream,long seq,long at,byte[] pcm,long localTime) {
        Source source=sources.get(from);
        if(source==null||!epoch.equals(room)||stream==null||stream.isEmpty()||stream.length()>128||
                pcm==null||pcm.length!=BYTES||seq<=0||seq>9007199254740991L||at<=0){denied++;return false;}
        return source.put(stream,seq,at,pcm,localTime);
    }
    synchronized int mix(long localTime,byte[] out) {
        if(out.length!=BYTES)throw new IllegalArgumentException("pcm length");
        Arrays.fill(sum,0);int count=0;
        for(Source s:sources.values()){
            byte[] frame=s.take(localTime);
            if(frame==null)continue;
            count++;
            for(int i=0,j=0;i<SAMPLES;i++,j+=2) {
                int sample=(frame[j]&255)|(frame[j+1]<<8);
                sum[i]+=(long)sample*s.volume;
            }
        }
        for(int i=0,j=0;i<SAMPLES;i++,j+=2) {
            long value=Math.max(-32768L,Math.min(32767L,sum[i]*speaker/10000L));
            out[j]=(byte)value;out[j+1]=(byte)(value>>8);
        }
        return count;
    }
    synchronized Stats stats(String id){return sources.containsKey(id)?sources.get(id).stats.copy():new Stats();}
    synchronized long denied(){return denied;}
    synchronized void clear(){sources.clear();}
}
