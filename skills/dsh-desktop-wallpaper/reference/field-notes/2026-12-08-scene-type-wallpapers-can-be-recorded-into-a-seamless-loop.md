---
title: Scene-type wallpapers can be recorded into a seamless loop
date: 2026-12-08
skill: dsh-desktop-wallpaper
verified: true
environment: Microsoft Windows NT 10.0.26200.0
dsh: unknown
tags: [workshop, scene, recording, loop, ffmpeg, video]
---

## 鐥囩姸锛圫ymptom锛?
A workshop item contains only scene.pkg (plus a 200x200 preview.gif) and no mp4; the previous guidance said the only option was a static preview image.

## 澶嶇幇锛圧epro锛?
1. Point the recorder at a workshop entry whose project.json type is scene
2. capture 16 s
3. run the period scan
4. encode with -frames:v <period> and an fps filter.

## 鏍瑰洜锛圕ause锛?
Scene wallpapers are GPU-computed from .tex textures, .mdl puppet meshes and .vert/.frag shaders (137 entries in PKGV0024); there is no video stream to extract, but the renderer runs locally.

## 瑙ｆ硶锛團ix锛?
Record the live render with the GPU desktop capture path (ddagrab, not gdigrab), then find the natural loop period by grey-scale frame correlation, then encode that many frames with an explicit fps filter. Full procedure: reference/scene-wallpaper-recording.md

## 楠岃瘉锛圴erification锛?
929 frame capture at 59-60 fps; period scan picked 511 frames (8.5167 s) with seam PSNR 35.7 dB; encoded 2.11 MB 1080p60 loop served over HTTP and played in the plugin.

## 褰卞搷涓庨€傜敤杈圭晫锛圫cope锛?
Applies to scene and web type wallpapers. Does NOT apply to video type entries, which should be transcoded directly instead of recorded. Requires the wallpaper engine client to be running on the user machine; recording is a local, personal-use copy.