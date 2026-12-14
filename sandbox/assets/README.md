# Assets

Videos the sandbox plays as cameras/media.

## `stairwell/`

**Link**: each source clip in the events table below links to its original
file. The dataset is at https://mevadata.org/.

**Description**: A fixed security camera on a stairwell door (camera
`admin.G326`), with ten events from six days of recording in 4 minutes 59
seconds.
Between one event and the next, the loop included, the stairwell is empty for 19
to 26 seconds.

**Copyright**: Kitware, Inc. and the Intelligence Advanced Research Projects
Activity, from the Multiview Extended Video with Activities (MEVA) dataset.

**License**: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed
from the original: cut, joined, scaled, cropped, denoised and re-encoded.

**Format**: H.264, 1280x720, 10 frames a second, a keyframe every 2 seconds, no
B-frames, no audio, 8.7 MB.

- 1280x720 fills the tests' 1280x800 viewport in fullscreen without upscaling.
- A keyframe every 2 seconds is what a typical camera sends.
- Typical cameras send no B-frames, and Chromium stalls on them over WebRTC.
- Strong denoising and a constant rate factor of 36 keep the file small, with no
  visible loss at full size.

The empty stretches are shorter than Frigate's default review cutoff times
(`review.alerts.cutoff_time`, 40 seconds, and `review.detections.cutoff_time`,
30 seconds). A Frigate playing this clip with the defaults merges neighboring
events into one review.

**Events**:

| #   | Time in the clip | Who                             | Source clip                          | Window kept  |
| --- | ---------------- | ------------------------------- | ------------------------------------ | ------------ |
| 1   | 0:11             | One person in a hi-vis vest     | [`2018-03-07.16-50-01.16-55-01`][1]  | 76 to 105 s  |
| 2   | 0:41             | Two people                      | [`2018-03-05.14-00-00.14-05-00`][2]  | 86 to 117 s  |
| 3   | 1:11             | One person with a suitcase      | [`2018-03-15.14-55-01.15-00-01`][3]  | 217 to 246 s |
| 4   | 1:38             | Two people                      | [`2018-03-11.13-50-00.13-55-00`][4]  | 109 to 139 s |
| 5   | 2:09             | One person                      | [`2018-03-07.17-00-01.17-05-01`][5]  | 124 to 154 s |
| 6   | 2:40             | One person with a backpack      | [`2018-03-13.15-50-01.15-55-01`][6]  | 113 to 141 s |
| 7   | 3:08             | Two people, one in a red coat   | [`2018-03-12.10-05-01.10-10-01`][7]  | 21 to 53 s   |
| 8   | 3:39             | A group carrying boxes          | [`2018-03-09.10-15-01.10-20-01`][8]  | 31 to 61 s   |
| 9   | 4:08             | Two people, one with a backpack | [`2018-03-11.14-00-00.14-05-00`][9]  | 8 to 38 s    |
| 10  | 4:41             | Two people, one in a cap        | [`2018-03-07.11-00-01.11-05-00`][10] | 111 to 141 s |

[1]: https://mevadata-public-01.s3.amazonaws.com/drops-123-r13/2018-03-07/16/2018-03-07.16-50-01.16-55-01.admin.G326.r13.avi
[2]: https://mevadata-public-01.s3.amazonaws.com/drops-123-r13/2018-03-05/14/2018-03-05.14-00-00.14-05-00.admin.G326.r13.avi
[3]: https://mevadata-public-01.s3.amazonaws.com/drops-123-r13/2018-03-15/15/2018-03-15.14-55-01.15-00-01.admin.G326.r13.avi
[4]: https://mevadata-public-01.s3.amazonaws.com/drops-123-r13/2018-03-11/13/2018-03-11.13-50-00.13-55-00.admin.G326.r13.avi
[5]: https://mevadata-public-01.s3.amazonaws.com/drops-123-r13/2018-03-07/17/2018-03-07.17-00-01.17-05-01.admin.G326.r13.avi
[6]: https://mevadata-public-01.s3.amazonaws.com/drops-123-r13/2018-03-13/15/2018-03-13.15-50-01.15-55-01.admin.G326.r13.avi
[7]: https://mevadata-public-01.s3.amazonaws.com/drops-123-r13/2018-03-12/10/2018-03-12.10-05-01.10-10-01.admin.G326.r13.avi
[8]: https://mevadata-public-01.s3.amazonaws.com/drops-123-r13/2018-03-09/10/2018-03-09.10-15-01.10-20-01.admin.G326.r13.avi
[9]: https://mevadata-public-01.s3.amazonaws.com/drops-123-r13/2018-03-11/14/2018-03-11.14-00-00.14-05-00.admin.G326.r13.avi
[10]: https://mevadata-public-01.s3.amazonaws.com/drops-123-r13/2018-03-07/11/2018-03-07.11-00-01.11-05-00.admin.G326.r13.avi

**Rebuild**: from the repository root, with `curl` and an `ffmpeg` that has
`libx264` (last built with ffmpeg 8.0.1). The script downloads the ten source
clips, about 1 GB, into `/tmp/meva`.

```sh
mkdir -p /tmp/meva sandbox/assets/stairwell
inputs=''
filters=''
streams=''
n=0

# Each line: the source clip's path in the MEVA bucket, then the first and last
# second of the window to keep.
while read -r key start end; do
  file="/tmp/meva/${key##*/}"
  [ -f "$file" ] ||
    curl -fsSL -o "$file" "https://mevadata-public-01.s3.amazonaws.com/$key"
  inputs="$inputs -ss $start -t $((end - start)) -i $file"
  filters="$filters[$n:v]fps=10,scale=1280:720:force_original_aspect_ratio=increase,"
  filters="${filters}crop=1280:720,hqdn3d=8:6:12:9,setsar=1[v$n];"
  streams="$streams[v$n]"
  n=$((n + 1))
done <<'EOF'
drops-123-r13/2018-03-07/16/2018-03-07.16-50-01.16-55-01.admin.G326.r13.avi 76 105
drops-123-r13/2018-03-05/14/2018-03-05.14-00-00.14-05-00.admin.G326.r13.avi 86 117
drops-123-r13/2018-03-15/15/2018-03-15.14-55-01.15-00-01.admin.G326.r13.avi 217 246
drops-123-r13/2018-03-11/13/2018-03-11.13-50-00.13-55-00.admin.G326.r13.avi 109 139
drops-123-r13/2018-03-07/17/2018-03-07.17-00-01.17-05-01.admin.G326.r13.avi 124 154
drops-123-r13/2018-03-13/15/2018-03-13.15-50-01.15-55-01.admin.G326.r13.avi 113 141
drops-123-r13/2018-03-12/10/2018-03-12.10-05-01.10-10-01.admin.G326.r13.avi 21 53
drops-123-r13/2018-03-09/10/2018-03-09.10-15-01.10-20-01.admin.G326.r13.avi 31 61
drops-123-r13/2018-03-11/14/2018-03-11.14-00-00.14-05-00.admin.G326.r13.avi 8 38
drops-123-r13/2018-03-07/11/2018-03-07.11-00-01.11-05-00.admin.G326.r13.avi 111 141
EOF

ffmpeg $inputs \
  -filter_complex "${filters}${streams}concat=n=$n:v=1:a=0[out]" -map '[out]' \
  -c:v libx264 -preset slow -crf 36 -g 20 -bf 0 -pix_fmt yuv420p \
  -movflags +faststart -y sandbox/assets/stairwell/stairwell.mp4
```

## `parking-lot/`

**Link**: each source clip in the events table below links to its original
file. The dataset is at https://mevadata.org/.

**Description**: A fixed security camera on a parking lot (camera
`bus.G340`).

`parking-lot.mp4` is the parking lot camera's live stream, which go2rtc plays in
a loop: 1 minute 47 seconds of one source clip, in which a white SUV pulls up,
its driver unloads the trunk, and the SUV reverses away (events 1 to 3 below).
It starts and ends with the lot empty, so nothing vanishes where the loop
restarts.

`clips/` holds eight events from four days of recording: four of cars and four
of people. Each event is one clip, named after its order and label (e.g.
`01-car.mp4`), with a thumbnail of the same name (e.g. `01-car.jpg`).
`../setup/setup.ts` copies the clips into Home Assistant's media, as the parking
lot camera's folder: a folder for each of the two days before today, holding
four clips each, renamed after their start time on that day.

**Copyright**: Kitware, Inc. and the Intelligence Advanced Research Projects
Activity, from the Multiview Extended Video with Activities (MEVA) dataset.

**License**: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed
from the original: cut, scaled, denoised and re-encoded; thumbnails taken from
it.

**Format**: as `stairwell.mp4`: `parking-lot.mp4` 7.4 MB, the clips 10.1 MB in
all. Thumbnails: JPEG, 640x360, 0.4 MB in all.

**Events**:

| #   | Label  | What happens                       | Source clip                          | Window kept  | Thumbnail at |
| --- | ------ | ---------------------------------- | ------------------------------------ | ------------ | ------------ |
| 1   | car    | A white SUV pulls up               | [`2018-03-05.13-15-00.13-20-00`][p1] | 75 to 87 s   | 81.0 s       |
| 2   | person | Its driver unloads the trunk       | [`2018-03-05.13-15-00.13-20-00`][p1] | 89 to 108 s  | 105.2 s      |
| 3   | car    | The white SUV reverses away        | [`2018-03-05.13-15-00.13-20-00`][p1] | 142 to 158 s | 154.2 s      |
| 4   | car    | A minivan reverses                 | [`2018-03-07.16-50-00.16-55-00`][p2] | 40 to 58 s   | 49.1 s       |
| 5   | person | Someone gets into the minivan      | [`2018-03-07.16-50-00.16-55-00`][p2] | 159 to 175 s | 162.5 s      |
| 6   | car    | A silver SUV pulls in and reverses | [`2018-03-07.16-55-00.17-00-00`][p3] | 15 to 35 s   | 25.7 s       |
| 7   | person | Someone walks past, texting        | [`2018-03-07.11-05-06.11-10-06`][p4] | 61 to 75 s   | 66.1 s       |
| 8   | person | A cyclist rides past               | [`2018-03-15.14-50-04.14-55-04`][p5] | 252 to 263 s | 254.8 s      |

[p1]: https://mevadata-public-01.s3.amazonaws.com/drops-123-r13/2018-03-05/13/2018-03-05.13-15-00.13-20-00.bus.G340.r13.avi
[p2]: https://mevadata-public-01.s3.amazonaws.com/drops-123-r13/2018-03-07/16/2018-03-07.16-50-00.16-55-00.bus.G340.r13.avi
[p3]: https://mevadata-public-01.s3.amazonaws.com/drops-123-r13/2018-03-07/17/2018-03-07.16-55-00.17-00-00.bus.G340.r13.avi
[p4]: https://mevadata-public-01.s3.amazonaws.com/drops-123-r13/2018-03-07/11/2018-03-07.11-05-06.11-10-06.bus.G340.r13.avi
[p5]: https://mevadata-public-01.s3.amazonaws.com/drops-123-r13/2018-03-15/14/2018-03-15.14-50-04.14-55-04.bus.G340.r13.avi

Each thumbnail shows the frame where the event's car or person is largest in
MEVA's box annotations (`<clip>.bus.G340.geom.yml`, beside the activities file
described in [Finding more events](#finding-more-events)), leaving out boxes
that touch the frame's edge.

**Rebuild**: from the repository root, with `curl` and an `ffmpeg` that has
`libx264` (the clips last built with ffmpeg 8.0.1, `parking-lot.mp4` with
8.1.3). The script downloads the five source clips, about 770 MB, into
`/tmp/meva`.

```sh
mkdir -p /tmp/meva sandbox/assets/parking-lot/clips
n=0

# Usage: encode <first second> <length> <source clip> <output>
encode() {
  # `-nostdin` stops ffmpeg reading the rest of the list below.
  ffmpeg -nostdin -ss "$1" -t "$2" -i "$3" \
    -vf 'fps=10,scale=1280:720,hqdn3d=8:6:12:9,setsar=1' -an \
    -c:v libx264 -preset slow -crf 36 -g 20 -bf 0 -pix_fmt yuv420p \
    -movflags +faststart -y "$4"
}

# Each line: the source clip's path in the MEVA bucket, the first second and
# length of the window kept, the second the thumbnail shows, then the label.
while read -r key start length thumbnail label; do
  file="/tmp/meva/${key##*/}"
  [ -f "$file" ] ||
    curl -fsSL -o "$file" "https://mevadata-public-01.s3.amazonaws.com/$key"
  n=$((n + 1))
  name="sandbox/assets/parking-lot/clips/$(printf '%02d' "$n")-$label"

  encode "$start" "$length" "$file" "$name.mp4"
  ffmpeg -nostdin -ss "$thumbnail" -i "$file" \
    -frames:v 1 -vf scale=640:360 -q:v 4 -y "$name.jpg"
done <<'EOF'
drops-123-r13/2018-03-05/13/2018-03-05.13-15-00.13-20-00.bus.G340.r13.avi 75 12 81.0 car
drops-123-r13/2018-03-05/13/2018-03-05.13-15-00.13-20-00.bus.G340.r13.avi 89 19 105.2 person
drops-123-r13/2018-03-05/13/2018-03-05.13-15-00.13-20-00.bus.G340.r13.avi 142 16 154.2 car
drops-123-r13/2018-03-07/16/2018-03-07.16-50-00.16-55-00.bus.G340.r13.avi 40 18 49.1 car
drops-123-r13/2018-03-07/16/2018-03-07.16-50-00.16-55-00.bus.G340.r13.avi 159 16 162.5 person
drops-123-r13/2018-03-07/17/2018-03-07.16-55-00.17-00-00.bus.G340.r13.avi 15 20 25.7 car
drops-123-r13/2018-03-07/11/2018-03-07.11-05-06.11-10-06.bus.G340.r13.avi 61 14 66.1 person
drops-123-r13/2018-03-15/14/2018-03-15.14-50-04.14-55-04.bus.G340.r13.avi 252 11 254.8 person
EOF

# The live stream: the first source clip from 70 to 177 seconds, which starts
# and ends with the lot empty.
encode 70 107 /tmp/meva/2018-03-05.13-15-00.13-20-00.bus.G340.r13.avi \
  sandbox/assets/parking-lot/parking-lot.mp4
```

## `doorbell/`

**Description**: A doorbell camera, filming a person walking up to the door and
pressing the doorbell.

`doorbell.mp4` is 1 minute 18 seconds of a single recording: the person presses
the doorbell exactly 5.0 seconds in, waits at the door, then leaves. It ends
with the recording's own opening, the empty porch and the first steps up the
path, so go2rtc's loop carries on into a continuous walk-up.

**License**: the repository's [MIT License](../../LICENSE).

**Format**: as `stairwell.mp4`, but 720x1280, the camera's own 9:16 portrait
shape, and 3.6 MB, with a silent Opus audio track: the card shows its audio
controls only for a stream with audio.

**Rebuild**: with an `ffmpeg` that has `libx264` and `libopus` (last built with
ffmpeg 9.0.2), from the original recording, which is not published: 1440x2560
H.264 from the camera, with no audio track.

```sh
# The original recording has the press at 44.34 seconds. The video plays its
# 10 fps frames from 39.3 to 112.0 seconds, then from 34.5 to 39.2 seconds, so
# the end of the video leads into its start.
ffmpeg -t 113 -i "$original" -filter_complex \
  '[0:v]fps=10,scale=720:1280,split[s1][s2];
   [s1]trim=start_frame=393:end_frame=1121,setpts=PTS-STARTPTS[a];
   [s2]trim=start_frame=345:end_frame=393,setpts=PTS-STARTPTS[b];
   [a][b]concat,hqdn3d=8:6:12:9,setsar=1[video];
   anullsrc=channel_layout=mono:sample_rate=48000:duration=77.6[audio]' \
  -map '[video]' -c:v libx264 -preset slow -crf 36 -g 20 -bf 0 -pix_fmt yuv420p \
  -map '[audio]' -c:a libopus -b:a 16k \
  -movflags +faststart -y sandbox/assets/doorbell/doorbell.mp4
```

## Finding more events

MEVA publishes annotations for its clips in
https://gitlab.kitware.com/meva/meva-data-repo, under
`annotation/DIVA-phase-2/MEVA/kitware/<date>/<hour>/`. For this camera,
`<clip>.admin.G326.activities.yml` lists activities such as
`person_enters_scene_through_structure` and `person_opens_facility_door`, each
with a `timespan` in frames at 30 frames a second. The source clips are listed
at https://mevadata-public-01.s3.amazonaws.com/?list-type=2&prefix=drops-123-r13/,
1,000 at a time.

An annotation can end while the person is still in view, so look at the frames
before choosing a window. For example, this command saves one image showing a
clip from 100 to 130 seconds, one frame per second, in a 6 by 5 grid:

```sh
ffmpeg -ss 100 -t 30 -i /tmp/meva/<clip>.admin.G326.r13.avi \
  -vf 'fps=1,scale=320:-1,tile=6x5' -frames:v 1 /tmp/sheet.png
```

To add an event, keep at least 10 seconds of empty stairwell either side of it,
add its line to the script, rebuild, and update the table above.
