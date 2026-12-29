#!/usr/bin/env bash
# The song and the picture the tests use, both made up here.
set -euo pipefail
mkdir -p /tmp/t
ffmpeg -v error -y -f lavfi -i "aevalsrc='0.5*sin(2*PI*(220+110*floor(mod(t*2,5)))*t)*exp(-3*mod(t,0.5))*(0.35+0.65*between(mod(t,40),12,34))|0.4*sin(2*PI*330*t)*exp(-4*mod(t,0.25))*(0.3+0.7*between(mod(t,40),12,34))':s=44100:d=214" -c:a aac -b:a 128k -movflags +frag_keyframe+empty_moov+default_base_moof -frag_duration 5000000 /tmp/t/song.m4a
ffmpeg -v error -y -f lavfi -i "gradients=s=1280x720:c0=#2b3fe0:c1=#ffb3d6:x0=0:y0=0:x1=1280:y1=720" -frames:v 1 /tmp/t/art.jpg
# A livelier looking one, for the store pictures.
ffmpeg -v error -y -f lavfi -i "aevalsrc='0.9*sin(2*PI*(196+65*floor(mod(t*1.6,4)))*t)*exp(-4.5*mod(t,0.62))*(0.25+0.75*abs(sin(t*0.83)*cos(t*0.29)))*(0.4+0.6*between(mod(t,50),11,36))+0.12*sin(2*PI*98*t)*abs(sin(t*2.1))':s=44100:d=180" -c:a aac -b:a 128k /tmp/t/listing.m4a
