package com.fuyoo.starbox;

/** Suppresses isolated stars in wide, opaque top-down reference photos only. */
final class HullBackdrop {
    private final int w,h,stride;
    private final int[] integral;

    HullBackdrop(int[] pixels,int width,int height) {
        w=width;h=height;stride=w+1;
        integral=new int[stride*(h+1)];
        for(int y=0;y<h;y++){
            int row=0;
            for(int x=0;x<w;x++){
                if(bright(pixels[y*w+x]))row++;
                integral[(y+1)*stride+x+1]=integral[y*stride+x+1]+row;
            }
        }
    }

    private static boolean bright(int argb) {
        int lum=((argb>>>16)&255)*54+((argb>>>8)&255)*183+(argb&255)*19;
        return (argb>>>24)>=128 && lum>24*256;
    }

    private int count(int x,int y,int radius) {
        int l=Math.max(0,x-radius),r=Math.min(w,x+radius+1);
        int t=Math.max(0,y-radius)*stride,b=Math.min(h,y+radius+1)*stride;
        return integral[b+r]-integral[b+l]-integral[t+r]+integral[t+l];
    }

    boolean keep(int x,int y,int argb) {
        if(!bright(argb)||count(x,y,2)<9)return false;
        // Larger stars can fill a 5x5 window, but have no surrounding hull pixels.
        return Math.min(w,h)<64 || count(x,y,12)>=96;
    }
}
