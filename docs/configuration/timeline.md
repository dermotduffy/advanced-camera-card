# `timeline`

Configures a `timeline` view used to show the timing sequence of events and
recordings across multiple cameras.

```yaml
timeline:
  # [...]
```

The `timeline` view opens on the most recent `window_seconds`. Pan or zoom the
timeline, or use the "Choose date" control, to navigate. Opening the timeline
from a thumbnail's timeline ('target') control shows that media instead.

You can interact with the timeline in a number of ways:

- Clicking on an event/review will take you to the media viewer for that event/review.
- Clicking on the "background", or a camera title, will take you to the recordings for that camera (seeking to the clicked time).
- Clicking on the time axis will take you to recordings for all cameras (seeking to the clicked time).

> [!TIP]
> Media in a [folder](./folders.md) is shown on the timeline when the card can
> read its date. See [Timeline and dated
> folders](./folders.md?id=timeline-and-dated-folders) for how the card uses dates
> parsed from folder titles.

| Option                 | Default | Description                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clustering_threshold` | `3`     | The minimum number of overlapping events to allow prior to clustering/grouping them. Higher numbers cause clustering to happen less frequently. Depending on the timescale/zoom of the timeline, the underlying timeline library may still allow overlaps for low values of this parameter -- for a fully "flat" timeline use the `ribbon` style. `0` disables clustering entirely. Only used in the `stack` style of timeline. |
| `controls`             |         | Configuration for the timeline controls. See [`controls`](#controls).                                                                                                                                                                                                                                                                                                                                                           |
| `show_recordings`      | `true`  | Whether to show recordings on the timeline (specifically: which hours have any recorded content).                                                                                                                                                                                                                                                                                                                               |
| `style`                | `stack` | Whether the timeline should show events as a single flat `ribbon` or a `stack` of events that are clustered using the `clustering_threshold`.                                                                                                                                                                                                                                                                                   |
| `window_seconds`       | `3600`  | The length of the default timeline in seconds. By default, 1 hour (`3600` seconds) is shown in the timeline.                                                                                                                                                                                                                                                                                                                    |

[](common/timeline-format-info.md ':include')

## `controls`

Configure the controls for the `timeline` view.

```yaml
timeline:
  controls:
    # [...]
```

| Option       | Default | Description                                                                                  |
| ------------ | ------- | -------------------------------------------------------------------------------------------- |
| `thumbnails` |         | Configures how thumbnails are shown on the `timeline` view. See [`thumbnails`](#thumbnails). |

### `thumbnails`

Configures how thumbnails are shown on the timeline.

```yaml
timeline:
  controls:
    thumbnails:
      # [...]
```

| Option                  | Default        | Description                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aspect_ratio`          | `1:1`          | The aspect ratio of the thumbnails, e.g. `16:9`. A thumbnail image of a different aspect ratio is cropped to fill the thumbnail. Thumbnails that show the whole camera frame (e.g. Frigate review thumbnails) suit the camera's aspect ratio. Thumbnails cropped around a detected object (e.g. Frigate event thumbnails) suit `1:1`.                                                                            |
| `style`                 | `auto`         | How details are presented for each thumbnail. `auto` chooses from the configuration and the available width. `plain` shows just the thumbnail without details. `overlay` shows the details over the thumbnail, `hover` shows those same details only while the pointer is over the thumbnail, and `panel` shows a details panel beside the thumbnail. `hover` is rendered as `overlay` when there is no pointer. |
| `mode`                  | `right`        | Whether to show the thumbnail carousel `below` the media, `above` the media, in a drawer to the `left` or `right` of the media or to hide it entirely (`none`). With `style: auto`, a `left` or `right` drawer shows a details panel beside each thumbnail, while `above` and `below` show the details on hover instead, or as a permanent overlay on touch devices without a pointer.                           |
| `order`                 | `oldest-first` | The order of the thumbnails in the thumbnail carousel, either `oldest-first` or `newest-first`. Only the carousel is reordered: next and previous in the media viewer keep their order.                                                                                                                                                                                                                          |
| `show_download_control` | `false`        | Whether to show the download control on each thumbnail.                                                                                                                                                                                                                                                                                                                                                          |
| `show_favorite_control` | `true`         | Whether to show the favorite ('star') control on each thumbnail.                                                                                                                                                                                                                                                                                                                                                 |
| `show_info_control`     | `true`         | Whether to show the info ('i') control on each thumbnail. Ignored when `style` is `panel` as the panel shows the information.                                                                                                                                                                                                                                                                                    |
| `show_review_control`   | `true`         | Whether to show the review ('check') control on each thumbnail.                                                                                                                                                                                                                                                                                                                                                  |
| `show_timeline_control` | `false`        | Whether to show the timeline ('target') control on each thumbnail.                                                                                                                                                                                                                                                                                                                                               |
| `size`                  | `100`          | The size of the longer side of the thumbnails in the thumbnail carousel in pixels. Must be &gt;= `75` and &lt;= `300`.                                                                                                                                                                                                                                                                                           |

> [!NOTE]
> The `show_*_control` options are advisory. A `false` always hides that control,
> but a `true` is only honored where there is sufficient space to usefully show
> the control.

> [!TIP]
> Holding a thumbnail shows the same information the info ('i') control does.

## Fully expanded reference

[](common/expanded-warning.md ':include')

```yaml
timeline:
  style: stack
  clustering_threshold: 3
  show_recordings: true
  window_seconds: 3600
  controls:
    thumbnails:
      mode: right
      order: oldest-first
      aspect_ratio: '1:1'
      size: 100
      style: auto
      show_download_control: false
      show_favorite_control: true
      show_info_control: true
      show_review_control: true
      show_timeline_control: false
```
