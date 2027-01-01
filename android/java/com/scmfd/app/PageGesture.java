package com.fuyoo.starbox;

/** A page turn starts only in unclaimed space, then commits once on release. */
final class PageGesture {
    private float startX, startY;
    private long started;
    private int direction, pointer=-1, page;
    static float edge(float width) { return Math.max(34f,Math.min(66f,width*.045f)); }
    boolean down(int current,float width,float x,float y,int id,long time,boolean free) {
        cancel();
        if (!free) return false;
        if (current==2) {
            if (x<=edge(width)) direction=1;
            else if (x>=width-edge(width)) direction=-1;
            else return false;
        }
        pointer=id; startX=x; startY=y; started=time; page=current;
        return true;
    }
    void move(float x,float y) {
        float dx=x-startX, dy=Math.abs(y-startY);
        if (dy>27 && dy>Math.abs(dx)*.75f || direction*dx < -24f) cancel();
    }
    int up(int current,float x,float y,int id,long time) {
        move(x,y);
        float dx=x-startX,dy=y-startY;
        boolean valid=pointer>=0 && pointer==id && current==page && time>=started && time-started<1000
                && Math.abs(dx)>=86 && Math.abs(dx)>1.6f*Math.abs(dy);
        cancel();
        return !valid ? current : (current+(dx>0?1:2))%3;
    }
    void cancel(){ direction=0; pointer=-1; }
}
