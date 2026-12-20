#!/usr/bin/env python3
"""Synthesises the UI sounds shipped in res/raw (stdlib only, no ffmpeg/numpy needed).

  sfx_click.wav    ~ Star Citizen MFD panel press: short glassy "thock" + soft tick (v16.4.4)
  sfx_progress.wav ~ sci-fi charge-up sweep for progress bars (1.5 s, ends with a lock-on blip)

Usage:  python gen_sfx.py [output_dir]      (default: ../res/raw next to this script)
"""
import math
import os
import random
import struct
import sys
import wave

SR = 48000


def write_wav(path, samples, peak=0.86):
    m = max(1e-9, max(abs(x) for x in samples))
    g = peak / m
    data = b"".join(struct.pack("<h", int(max(-1.0, min(1.0, x * g)) * 32767)) for x in samples)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(data)
    rms = math.sqrt(sum((x * g) ** 2 for x in samples) / len(samples))
    print("%-18s %6.3fs  peak %.2f  rms %.3f  %d bytes" % (
        os.path.basename(path), len(samples) / SR, peak, rms, os.path.getsize(path)))


def make_click():
    """Panel press: snappy noise transient, hollow mid 'thock' with a tiny pitch drop,
    soft low body and a brief high tick so it reads as a physical touch panel."""
    rng = random.Random(1644)
    n = int(SR * 0.115)
    out = [0.0] * n
    ph_body = ph_low = ph_tick = ph_hi = ph_sheen = 0.0
    lp = hp_prev = 0.0
    for i in range(n):
        t = i / SR
        # 1) airy attack noise, gently band limited (one-pole LP minus DC)
        wn = rng.uniform(-1.0, 1.0)
        lp += 0.62 * (wn - lp)
        hp = lp - hp_prev
        hp_prev = lp
        nz = (hp * 0.55 + lp * 0.35) * math.exp(-t / 0.0022)

        # 2) main hollow body: 790 -> 540 Hz with a fast pitch drop
        f1 = 540.0 + 250.0 * math.exp(-t / 0.016)
        ph_body += 2 * math.pi * f1 / SR
        env1 = (1 - math.exp(-t / 0.0007)) * math.exp(-t / 0.021)
        body = math.sin(ph_body) * env1 * 0.62

        # 3) low thump under it
        f0 = 190.0 + 70.0 * math.exp(-t / 0.020)
        ph_low += 2 * math.pi * f0 / SR
        env0 = (1 - math.exp(-t / 0.001)) * math.exp(-t / 0.030)
        low = math.sin(ph_low) * env0 * 0.32

        # 4) glassy ticks
        ph_tick += 2 * math.pi * 2150.0 / SR
        ph_hi += 2 * math.pi * 3450.0 / SR
        tick = math.sin(ph_tick) * math.exp(-t / 0.0045) * 0.17
        tick += math.sin(ph_hi) * math.exp(-t / 0.0022) * 0.085

        # 5) short warm tail
        ph_sheen += 2 * math.pi * 980.0 / SR
        sheen = math.sin(ph_sheen) * math.exp(-t / 0.014) * 0.07

        s = nz * 0.50 + body + low + tick + sheen
        out[i] = math.tanh(s * 1.25) / math.tanh(1.25)

    # smooth the last 12 ms so the sample never ends on a click
    edge = int(SR * 0.012)
    for i in range(edge):
        out[n - 1 - i] *= i / edge
    return out


def make_progress(dur=1.5):
    """Charge-up: rising filtered sweep + fifth shimmer + accelerating tremolo + air noise,
    then a bright lock-on blip at the end (aligned with progress reaching 100%)."""
    rng = random.Random(2087)
    n = int(SR * dur)
    out = [0.0] * n
    end_ramp = 1.37            # sweep peaks here; blip occupies the rest
    fade_start = end_ramp - 0.035
    ph1 = ph2 = ph_air = ph_trem = ph_a = ph_b = 0.0
    air_lp = 0.0
    for i in range(n):
        t = i / SR
        p = min(1.0, t / end_ramp)
        # exponential pitch rise 165 -> 780 Hz, a bit faster at the end
        f = 165.0 * (780.0 / 165.0) ** (p ** 1.18)
        ph1 += 2 * math.pi * f / SR
        tone = math.sin(ph1) + 0.30 * math.sin(2 * ph1 + 0.3) + 0.10 * math.sin(3 * ph1)

        # fifth above with slow vibrato -> sci-fi shimmer
        f2 = f * 1.4983 * (1 + 0.003 * math.sin(2 * math.pi * 5.2 * t))
        ph2 += 2 * math.pi * f2 / SR
        shim = math.sin(ph2) * 0.20

        # pulses that accelerate as the bar fills
        rate = 6.5 + 22.0 * (p ** 1.6)
        ph_trem += 2 * math.pi * rate / SR
        depth = 0.26 + 0.22 * p
        mod = 1.0 - depth * (0.5 + 0.5 * math.sin(ph_trem))

        # airy noise riding a rising carrier (ring-modulated noise)
        fa = 1300.0 * (5200.0 / 1300.0) ** p
        ph_air += 2 * math.pi * fa / SR
        air_lp += 0.35 * (rng.uniform(-1.0, 1.0) * math.sin(ph_air) - air_lp)
        air = air_lp * (p ** 1.7) * 0.22

        env = (1 - math.exp(-t / 0.035)) * (0.28 + 0.72 * (p ** 0.85))
        if t > fade_start:
            env *= math.exp(-(t - fade_start) / 0.011)
        main = (tone * 0.50 + shim * 0.5) * mod * env + air

        blip = 0.0
        if t >= end_ramp:
            dt = t - end_ramp
            eb = (1 - math.exp(-dt / 0.0015)) * math.exp(-dt / 0.040)
            ph_a += 2 * math.pi * 1318.5 / SR
            ph_b += 2 * math.pi * 1975.5 / SR
            blip = (math.sin(ph_a) + 0.55 * math.sin(ph_b) + 0.22 * math.sin(2 * ph_a)) * eb * 0.42

        out[i] = main + blip

    edge = int(SR * 0.014)
    for i in range(edge):
        out[n - 1 - i] *= i / edge
    return out


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    outdir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(here, "..", "res", "raw")
    outdir = os.path.abspath(outdir)
    os.makedirs(outdir, exist_ok=True)
    write_wav(os.path.join(outdir, "sfx_click.wav"), make_click(), peak=0.86)
    write_wav(os.path.join(outdir, "sfx_progress.wav"), make_progress(), peak=0.82)


if __name__ == "__main__":
    main()
