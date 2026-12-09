# Assets

Recorded video the stack plays as a camera, so Frigate has people to detect.

## `stairwell.mp4`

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
mkdir -p /tmp/meva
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
  -movflags +faststart -y tests/e2e/stack/assets/stairwell.mp4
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
