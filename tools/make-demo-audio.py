#!/usr/bin/env python3
"""Generate the demo backing track used by the "load example" button.

The beat is 100 BPM in A minor, and every KRC word start gets a soft
marimba-ish pluck so the word highlighting is audibly in sync.
"""
import math
import wave

import numpy as np

SR = 44100
BPM = 100
BEAT = 60.0 / BPM
DURATION = 56.0
N = int(SR * DURATION)

# Word starts (seconds) copied from the sample KRC in app.js.
WORD_STARTS = [
    21.44, 22.16, 22.40, 26.08, 26.40, 26.72, 27.20,
    32.00, 32.42, 32.80, 33.40, 33.70, 34.22,
    40.00, 40.38, 40.68, 41.42, 41.76,
]

PENTATONIC = [220.00, 261.63, 293.66, 329.63, 392.00, 440.00, 523.25]

rng = np.random.default_rng(7)
mix = np.zeros(N, dtype=np.float64)


def add(signal, at_sec, gain=1.0):
    start = int(at_sec * SR)
    if start >= N:
        return
    end = min(N, start + len(signal))
    mix[start:end] += signal[: end - start] * gain


def env(length, attack=0.004, decay=6.0):
    t = np.arange(length) / SR
    a = np.minimum(1.0, t / max(attack, 1e-6))
    return a * np.exp(-decay * t)


def kick():
    length = int(SR * 0.30)
    t = np.arange(length) / SR
    freq = 118.0 * np.exp(-22.0 * t) + 46.0
    phase = 2 * np.pi * np.cumsum(freq) / SR
    body = np.sin(phase) * np.exp(-7.5 * t)
    click = rng.normal(0, 1, length) * np.exp(-90.0 * t) * 0.25
    return body * 0.95 + click


def snare():
    length = int(SR * 0.20)
    t = np.arange(length) / SR
    noise = rng.normal(0, 1, length)
    kernel = np.ones(6) / 6
    noise = noise - np.convolve(noise, kernel, mode="same")
    body = np.sin(2 * np.pi * 186.0 * t) * np.exp(-26.0 * t) * 0.45
    return noise * np.exp(-24.0 * t) * 0.42 + body


def hat(open_hat=False):
    length = int(SR * (0.16 if open_hat else 0.055))
    t = np.arange(length) / SR
    noise = rng.normal(0, 1, length)
    kernel = np.ones(3) / 3
    noise = noise - np.convolve(noise, kernel, mode="same")
    return noise * np.exp(-(30.0 if open_hat else 95.0) * t) * 0.2


def bass(freq, dur):
    length = int(SR * dur)
    t = np.arange(length) / SR
    wave_ = np.sin(2 * np.pi * freq * t) + 0.35 * np.sin(4 * np.pi * freq * t)
    return wave_ * env(length, 0.008, 3.2) * 0.32


def pad(freqs, dur):
    length = int(SR * dur)
    t = np.arange(length) / SR
    signal = np.zeros(length)
    for i, f in enumerate(freqs):
        detune = 1.0 + (i - len(freqs) / 2) * 0.0016
        signal += np.sin(2 * np.pi * f * detune * t)
    signal /= max(1, len(freqs))
    a = np.minimum(1.0, t / 0.6)
    r = np.minimum(1.0, np.maximum(0.0, (dur - t) / 0.8))
    return signal * a * r * 0.16


def pluck(freq):
    length = int(SR * 0.5)
    t = np.arange(length) / SR
    tone = (
        np.sin(2 * np.pi * freq * t)
        + 0.5 * np.sin(2 * np.pi * freq * 2.0 * t)
        + 0.22 * np.sin(2 * np.pi * freq * 3.01 * t)
    )
    return tone * env(length, 0.003, 9.0) * 0.2


# --- drums -------------------------------------------------------------
bar_len = BEAT * 4
bars = int(math.ceil(DURATION / bar_len))
for bar in range(bars):
    bar_start = bar * bar_len
    for beat in range(4):
        at = bar_start + beat * BEAT
        if beat in (0, 2):
            add(kick(), at, 0.85)
        if beat in (1, 3):
            add(snare(), at, 0.5)
        add(hat(), at, 0.7)
        add(hat(), at + BEAT / 2, 0.45)
        if beat == 3:
            add(hat(open_hat=True), at + BEAT / 2, 0.5)
    add(kick(), bar_start + 2.5 * BEAT, 0.4)

# --- bass --------------------------------------------------------------
ROOT = 55.0  # A1
progression = [0, 0, 3, 5, 3, 0, -2, 0]
for bar in range(bars):
    semis = progression[bar % len(progression)]
    freq = ROOT * (2 ** (semis / 12))
    for beat in range(4):
        add(bass(freq, BEAT * 0.9), bar * bar_len + beat * BEAT, 0.9)

# --- pad ---------------------------------------------------------------
CHORDS = [
    [220.00, 261.63, 329.63],
    [174.61, 220.00, 261.63],
    [196.00, 246.94, 293.66],
    [196.00, 261.63, 392.00],
]
for bar in range(bars):
    add(pad(CHORDS[bar % len(CHORDS)], bar_len * 1.02), bar * bar_len, 1.0)

# --- word plucks (the sync cue) ---------------------------------------
for i, start in enumerate(WORD_STARTS):
    freq = PENTATONIC[i % len(PENTATONIC)] * 2
    add(pluck(freq), start, 1.0)

# --- master ------------------------------------------------------------
mix = np.tanh(mix * 1.05)
fade = int(SR * 1.2)
mix[:fade] *= np.linspace(0, 1, fade)
mix[-fade:] *= np.linspace(1, 0, fade)
mix *= 0.92 / max(1e-9, np.max(np.abs(mix)))

left = mix
right = np.concatenate([np.zeros(int(SR * 0.006)), mix])[:N] * 0.98 + mix * 0.02

pcm = np.empty(N * 2, dtype=np.int16)
pcm[0::2] = np.clip(left * 32767, -32768, 32767).astype(np.int16)
pcm[1::2] = np.clip(right * 32767, -32768, 32767).astype(np.int16)

with wave.open("demo/demo-beat.wav", "wb") as fh:
    fh.setnchannels(2)
    fh.setsampwidth(2)
    fh.setframerate(SR)
    fh.writeframes(pcm.tobytes())
print("wrote demo/demo-beat.wav")
