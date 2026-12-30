#!/usr/bin/env python3
"""Turns a video into the animated picture of the README: animated_preview.py <video.mp4> <out.webp>. Needs ffmpeg and Pillow.

Every picture is stored whole. The encoders that store only the difference, as the one in ffmpeg, leave stains on dark screens.
"""
import subprocess
import sys

from PIL import Image

WIDTH, HEIGHT, FPS = 880, 496, 10


def main(video, out):
    command = ["ffmpeg", "-loglevel", "error", "-i", video, "-vf", f"fps={FPS},scale={WIDTH}:{HEIGHT}:flags=lanczos", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    raw = subprocess.run(command, capture_output=True, check=True).stdout
    size = WIDTH * HEIGHT * 3
    first, *others = [Image.frombytes("RGB", (WIDTH, HEIGHT), raw[at:at + size]) for at in range(0, len(raw), size)]
    first.save(out, save_all=True, append_images=others, duration=1000 // FPS, loop=0, quality=42, method=4, kmin=0, kmax=1)


if __name__ == "__main__":
    main(*sys.argv[1:])
