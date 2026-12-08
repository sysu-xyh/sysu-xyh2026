---
title: Scene-type wallpapers can be recorded into a seamless loop
date: 2026-12-08
skill: dsh-desktop-wallpaper
verified: true
environment: Microsoft Windows NT 10.0.26200.0
dsh: unknown
tags: [workshop, scene, recording, loop, ffmpeg, video]
---

## 症状（Symptom）

A workshop item contains only scene.pkg plus a 200x200 preview.gif and no mp4; previous guidance said the only option was a static preview image.

## 复现（Repro）

1. Point the recorder at a workshop entry whose project.json type is scene
2. capture 16 s
3. run the period scan
4. encode with -frames:v <period> and an fps filter.

## 根因（Cause）

Scene wallpapers are GPU-computed from textures, puppet meshes and shaders (137 entries in PKGV0024); there is no video stream to extract, but the renderer runs locally.

## 解法（Fix）

Record the live render with GPU desktop capture (ddagrab, not gdigrab), find the natural loop period by greyscale frame correlation, then encode that many frames with an explicit fps filter. Full procedure: reference/scene-wallpaper-recording.md

## 验证（Verification）

929 frame capture at 59-60 fps; period scan picked 511 frames = 8.5167 s with seam PSNR 35.7 dB; encoded a 2.11 MB 1080p60 loop served over HTTP and played in the plugin.

## 影响与适用边界（Scope）

Applies to scene and web type wallpapers, not to video type entries which should be transcoded directly. Requires the wallpaper engine client running on the user machine; the recording stays a local personal-use copy.