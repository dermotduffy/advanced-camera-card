# `folders`

[](./common/experimental-warning.md ':include')

The `folders` stanza is used for configuring folders from which media/subfolders may be viewed.

> [!TIP]
> To configure the behavior of the gallery in which folders are displayed, see the [`media_gallery` configuration](./media-gallery.md).

```yaml
folders:
  # [...]
```

| Option       | Default      | Description                                                                                                                                                                                                                                                                                   |
| ------------ | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`         |              | An optional folder `id` which can be used by [camera `media` configuration](./cameras/README.md#media) (see [worked example](../examples.md?id=show-a-folder-as-a-cameras-default-media)) or [`folder` actions](./actions/custom/README.md?id=folder) to show a particular folder's contents. |
| `ha`         |              | Options for `ha` folder types. See [`ha`](#ha).                                                                                                                                                                                                                                               |
| `icon`       |              | An optional folder icon.                                                                                                                                                                                                                                                                      |
| `navigation` | `restricted` | Whether the user may navigate above the configured folder. `restricted` treats the configured folder as the root, `unrestricted` allows the user to navigate above it. See [Folder Navigation](../usage/folder-navigation.md) for usage information.                                          |
| `title`      |              | An optional folder title.                                                                                                                                                                                                                                                                     |
| `type`       | `ha`         | The type of folder, `ha` for Home Assistant media folders (currently the only supported type of folder).                                                                                                                                                                                      |

## `ha`

Used to specify a path to Home Assistant media.

```yaml
folders:
  - type: ha
    ha:
      # [...]
```

| Option | Default                     | Description                                                                                                                                                                                     |
| ------ | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`  |                             | An optional Home Assistant `Media` browser URL to use as the query base. If `path` is also specified, those matchers/parsers are applied against folders "below" the folder specified in `url`. |
| `path` | [`{ id: media-source:// }`] | An optional array of parsers and matchers to dynamically compare and extract metadata from the Home Assistant media folder hierarchy. See [`path`](#path).                                      |

> [!NOTE]
> The `url` is never fetched, nor sent over the network. It is only processed locally in your browser. The host part of the URL can optionally be removed.

### `path`

An array of values that represents the path to a Home Assistant media item, e.g.
a media item at a path of `one/two/three` would be represented by a path array
of length three.

| Option     | Default | Description                                                                                                                                                                    |
| ---------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`       |         | An optional exact media item to select, usually the parent of where `matchers` and `parsers` should apply.                                                                     |
| `matchers` |         | An optional array of matchers to evaluate whether to return a given media item. If no matcher is specified, everything in the given folder matches. See [Matchers](#matchers). |
| `parsers`  |         | An optional array of parsers that extract data out of a media item. See [Parsers](#parsers).                                                                                   |

If `url` is also specified, parsers/matchers are applied starting at that
folder, otherwise they are applied from the media source root (i.e.
`media-source://`).

```yaml
folders:
  - type: ha
    ha:
      path:
        # [...]
```

> [!TIP]
> To match everything at a given level while parsing nothing would simply be
> represented by an empty object `{}`

> [!TIP]
> See [Folder Navigation](../usage/folder-navigation.md) for how these levels
> behave as the user navigates into and out of folders.

#### Matchers

Matches are used to match a given media item. Multiple matchers may be specified
to perform multiple tests. A given match may match multiple items. If an item
does not match, it will not be returned to the user nor (in case of subfolders)
feature in future traversals.

> [!TIP]
> The higher in the path you can match, the more performant the query.

##### Matcher: `date` / `startdate`

Match if the media was started more recently than the provided date information.

> [!IMPORTANT]
> Matching based on date requires the media has been parsed with the [`date` parser](#parser-date-startdate) somewhere above or equal to the position of the matcher in the `path` hierarchy.

```yaml
type: date
# [...]
```

| Parameter       | Default | Description                                |
| --------------- | ------- | ------------------------------------------ |
| `since.minutes` | 0       | Media no older than this many minutes ago. |
| `since.hours`   | 0       | Media no older than this many hours ago.   |
| `since.days`    | 0       | Media no older than this many days ago.    |
| `since.months`  | 0       | Media no older than this many months ago.  |
| `since.years`   | 0       | Media no older than this many years ago.   |

**Matching folders**: a folder matches when it _may_ contain media that started
`since` then, even if the folder itself started earlier. For example, a folder
titled with today's date starts at midnight, yet at `15:00` it matches
`since: { hours: 12 }` as it may hold media from the last 12 hours. A matcher on
folders therefore chooses which folders the card _opens_, and does not itself
check the media inside them. See [Timeline and dated
folders](#timeline-and-dated-folders) for what a dated folder is assumed to
contain.

> [!TIP]
> Each folder the card opens is a request to Home Assistant, which may be slow.
> Adding the same `date` matcher at both the folder and the media level opens
> the fewest folders and returns only the matching media:
>
> ```yaml
> path:
>   - id: media-source://media_source/local/recordings
>   # Day folders: opens only those that may hold media from the
>   # last 7 days.
>   - parsers:
>       - type: date
>         format: yyyy-MM-dd
>     matchers:
>       - type: date
>         since:
>           days: 7
>   # Files: returns only those that started in the last 7 days.
>   - parsers:
>       - type: startdate
>         regexp: '^\d{2}:\d{2}:\d{2}'
>         format: HH:mm:ss
>     matchers:
>       - type: date
>         since:
>           days: 7
> ```
>
> Without the matcher on the day folders, the same media is returned, but every
> day folder is opened to retrieve them (which is possibly slower).

##### Matcher: `or`

Match if any single matcher matches.

```yaml
type: or
# [...]
```

| Parameter  | Description                                                  |
| ---------- | ------------------------------------------------------------ |
| `type`     | Must be `or`.                                                |
| `matchers` | An array of other matchers only one of which needs to match. |

##### Matcher: `template`

Match against a template.

```yaml
type: template
# [...]
```

| Parameter        | Description                                                            |
| ---------------- | ---------------------------------------------------------------------- |
| `type`           | Must be `template`.                                                    |
| `value_template` | A [template](./templates.md?id=media-matching) to match media against. |

Exclude media by name, e.g. a `snapshots` folder alongside the clips:

```yaml
matchers:
  - type: template
    value_template: "{{ acc.media.title != 'snapshots' }}"
```

##### Matcher: `title`

Match against the media item title.

```yaml
type: title
# [...]
```

| Parameter | Description                                                          |
| --------- | -------------------------------------------------------------------- |
| `type`    | Must be `title`.                                                     |
| `regexp`  | An optional regular expression to match against the title.           |
| `title`   | An optional exact value (case-sensitive) to match against the title. |

#### Parsers

Parsers are used to extract data from a media item (e.g. an event start time).
Parsed data is propagated down the hierarcy, e.g. a given media item inherits
the metadata of its parents (except end dates and thumbnails, which only apply
to the item they are parsed from).

##### Parser `date` / `startdate`

Parses a start date from a media title. `date` is an convenient alias for
`startdate`.

```yaml
type: date
# [...]
```

| Parameter | Description                                                                                                                                                                                                                                                                                                 |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`    | Must be `date` or `startdate`.                                                                                                                                                                                                                                                                              |
| `format`  | A [`date-fns` format string](https://date-fns.org/docs/parse). If unspecified, [`any-date-parser`](https://www.npmjs.com/package/any-date-parser) is used to parse a date and/or time which covers many common cases. In the event of missing or inaccurate metadata, specifying a precise format may help. |
| `regexp`  | An optional regular expression to first match the title against before parsing. May be used to match against a subset of the string, see [tip below](#regular-expression-matching).                                                                                                                         |

A title may hold only part of a date (e.g. `11` or `10:30:00`). The rest of the
date is taken from the nearest dated folder above it, or from today's date when
there is none, e.g. a title with no year, and also no year in a folder above it,
is assumed to be from this year. The folder that an `id` or `url` names is not
itself parsed, so start the `path` above any folder whose title holds part of
the date.

##### Parser `enddate`

Parses an end date from a media title. Without an end date, media is shown as
an instant on the timeline at its start date. With one, media is shown as a
range, and the timeline can seek within it (e.g. with the
[`scrubbing`](profiles.md?id=scrubbing) profile).

```yaml
type: enddate
# [...]
```

| Parameter | Description                                              |
| --------- | -------------------------------------------------------- |
| `type`    | Must be `enddate`.                                       |
| `format`  | As for the [`startdate` parser](#parser-date-startdate). |
| `regexp`  | As for the [`startdate` parser](#parser-date-startdate). |

When only a time is parsed, the day of the end date is taken from the start
date. An end date before the start date is assumed to be on the following day,
e.g. `22:18:51 - 00:00:00` ends at midnight.

For example, to parse both times out of a title such as `05:54:10 - 08:26:53`:

```yaml
parsers:
  - type: startdate
    regexp: '^\d{2}:\d{2}:\d{2}'
    format: HH:mm:ss
  - type: enddate
    regexp: '- (?<value>\d{2}:\d{2}:\d{2})$'
    format: HH:mm:ss
```

##### Parser `thumbnail`

Sets the thumbnail of a media item to an image elsewhere in your Home Assistant
media. Home Assistant, nor this card, will _generate_ thumbnails for media
files, but this parser allows the use of pre-existing thumbnails to be used in
the card gallery.

```yaml
type: thumbnail
# [...]
```

| Parameter        | Description                                                                                                                                                                                                                                                                         |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`           | Must be `thumbnail`.                                                                                                                                                                                                                                                                |
| `regexp`         | An optional regular expression that extracts a value from the media title. An image whose title yields the same value as another media item in the same folder becomes that item's thumbnail. May not be used with `value_template`. See [tip below](#regular-expression-matching). |
| `value_template` | An optional [template](./templates.md?id=media-matching) that renders the Home Assistant media source ID, or a URL, of this media's thumbnail. May not be used with `regexp`.                                                                                                       |

If neither `regexp` nor `value_template` is specified, media in the same folder
is matched by title with the final file extension removed, e.g. `front-door.mp4`
is matched with `front-door.jpg`. A folder is matched by its whole title, as it
has no file extension to remove.

Multiple `thumbnail` parsers may be specified. Each is applied in turn to media
that does not yet have a thumbnail, so a later parser acts as a fallback for
media an earlier one did not match.

An image that serves as the thumbnail of media in the same folder is automatically hidden from inclusion in media views.

> [!NOTE]
> Folders may be given thumbnails in the same way as media, e.g. a folder named
> `2026-08-28` is matched with an image named `2026-08-28.jpg` in the same
> parent folder.

> [!WARNING]
> The card does not resize thumbnails, so whatever image is configured is fetched
> at its full size. Images are only fetched as they scroll into view, but a
> gallery of full-size photographs will still be substantially slower to load
> than one of small purpose-made thumbnails.

> [!TIP]
> A `value_template` may render the media source ID of _any_ Home Assistant media,
> so thumbnails may be kept in an entirely separate directory to the media they
> depict if desired. That directory must be under a [Home Assistant media
> directory](https://www.home-assistant.io/more-info/local-media/setup-media/#using-custom-folders). Resulting media must be an image.

> [!IMPORTANT]
> A thumbnail is only hidden when it is in the same folder as its media. If the
> card also browses the folder that holds the thumbnails (e.g. a card showing
> `front-door` with thumbnails in `front-door/thumbnails/`), each thumbnail is
> also shown as media in its own right when that folder is navigated to. To
> avoid this, either keep thumbnails somewhere the card does not browse, or exclude
> them with a [matcher](#matchers) (see the [thumbnail
> examples](#thumbnail-examples)).

###### Thumbnail examples

An image alongside the media it depicts, e.g. `front-door.mp4` and
`front-door.jpg`:

```yaml
parsers:
  - type: thumbnail
```

Thumbnails in a separate directory tree that mirrors the media, e.g.
`my_media/2026-08-28/front-door.mp4` and
`my_thumbnails/2026-08-28/front-door.jpg`:

```yaml
parsers:
  - type: thumbnail
    value_template: >-
      {{ acc.media.id | replace('/my_media/', '/my_thumbnails/') |
      regex_replace('\.[^.]+$', '.jpg') }}
```

A thumbnail with a different name to the media, e.g. `2026-08-28_14-30-00.mp4`
and `2026-08-28_14-30-00_thumb.jpg`. `(?<value>.+?)` keeps the title up to an
optional `_thumb` suffix and the file extension, so both titles yield
`2026-08-28_14-30-00`:

```yaml
parsers:
  - type: thumbnail
    regexp: '^(?<value>.+?)(?:_thumb)?\.[^.]+$'
```

A thumbnail that keeps the media extension, e.g. `front-door.mp4` and
`front-door.mp4.jpg`. `[^.]+` keeps everything up to the first `.`, so both
titles yield `front-door`:

```yaml
parsers:
  - type: thumbnail
    regexp: '^(?<value>[^.]+)'
```

A folder of images, where each image is shown as its _own_ thumbnail without
any other configuration:

```yaml
parsers:
  - type: thumbnail
```

Thumbnails named after the media file in the same directory. The template builds
the media source ID from the media title rather than rewriting its ID:

```yaml
parsers:
  - type: thumbnail
    value_template: >-
      media-source://media_source/local/thumbs/{{ acc.media.title |
      regex_replace('\.[^.]+$', '.jpg') }}
```

Thumbnails kept in a `thumbnails` folder inside the media folder, e.g.
`front-door/clip.mp4` and `front-door/thumbnails/clip.jpg`. The card browses
`front-door`, so it would also show the `thumbnails` folder. A matcher excludes
the thumbnail folder, and the card still uses the images within it as
thumbnails:

```yaml
path:
  - matchers:
      - type: template
        value_template: "{{ acc.media.title != 'thumbnails' }}"
    parsers:
      - type: thumbnail
        value_template: >-
          media-source://media_source/local/front-door/thumbnails/{{
          acc.media.title | regex_replace('\.[^.]+$', '.jpg') }}
```

Thumbnails served by a webserver, where the template renders an ordinary URL
instead of a media source ID:

```yaml
parsers:
  - type: thumbnail
    value_template: >-
      https://thumbs.mydomain.io/{{ acc.media.title |
      regex_replace('\.[^.]+$', '.jpg') }}
```

One fixed image for a whole folder since a `value_template` that contains no
template is just used as-is:

```yaml
parsers:
  - type: thumbnail
    value_template: media-source://media_source/local/branding/front-door.jpg
```

See [Folder Thumbnails](../examples.md?id=folder-thumbnails) for additional examples.

## Advanced

### Regular Expression Matching

For `matchers` and `parsers` that support the `regexp` option, it may be used to
compare against only a portion of the media title. By default, that portion is
whatever part of the title matches the given regexp. For extra-precision, use a
named regexp group called `value`.

For example, pulling time values out of a media title, before parsing them with
a `HH:mm:ss` format.

```yaml
parsers:
  - type: date
    regexp: "\d{2}:\d{2}:\d{2}"
    format: HH:mm:ss
```

Similarly, this example uses a named group to refer to the text at the end of
the title.

```yaml
parsers:
  - type: date
    regexp: '^Time: (?<value>.*)+'
    format: HH:mm:ss
```

In this contrived example, the regular expression is used to extract either
`Low` or `High` from the title, and then match only the `High` entry.

```yaml
matchers:
  - type: title
    regexp: '(?<value>Low|High) Resolution'
    title: High
```

### Timeline and dated folders

The [timeline](./timeline.md) only needs media surrounding the time it is
showing. Folders whose titles are parsed as dates (see the [`date`
parser](#parser-date-startdate)) are only opened when they may contain that
media, with others opened as the timeline is panned through time. A title may
hold only part of a date, in which case the rest is taken from the folders above
it (e.g. a folder `25` inside `2026/11` is opened when the timeline is panned
through `2026/11/25`).

A dated folder is assumed to contain media that starts between its own date and
the date of the next folder alongside it, and no later than the dated folder it
is inside does (e.g. `31` inside `2026/10` contains media that starts before
`2026/11`). Media is also assumed to last at most
24 hours, so a folder is opened if its media _may_ have started up to 24 hours
before the time being shown (e.g. a recording that crosses midnight).

Folders whose titles have no date are always opened, even inside a dated folder,
since they may still hold dated media to show on the timeline.
[Matchers](#matchers) still apply, so a `date` matcher with `since` limits how
far back the timeline can show.

Folders themselves (as distinct from the media within them), and media without
any date, cannot be placed on the timeline, and are omitted.

The [gallery](./media-gallery.md) loads media a page at a time (see
[`media_chunk_size`](./performance.md)). Dated folders (folders whose titles are
parsed as dates by the [`date` parser](#parser-date-startdate)) are opened
newest first until there is a page's worth of media, and loading more opens
folders as needed. Folders without a parsed date are always opened to find dated
media within them. Folders and media without any date are shown after all dated
media.

> [!IMPORTANT]
> For media to be shown on the timeline, and in dated order in the gallery, ensure
> each folder's title (together with the titles of the folders above it) give
> the date its media starts from, and that no single media item lasts longer
> than 24 hours.

If your folders don't fit these assumptions and you can't change them (e.g.
using an integration with a fixed structure), you can stop the card reading
dates from those folder titles, which treats them as undated and always opens
them (slower). Either remove the `date` parser from that folder
level, or give it a [`regexp`](#regular-expression-matching) that only matches
file names so that it's not parsed from folders, e.g.:

```yaml
parsers:
  - type: date
    regexp: '(?<value>.*)\.mp4'
```

Those folders are then shown with the undated items.

### Understanding Media Source IDs and "parent folders"

Home Assistant Media Source IDs are typically long integration-specific non-user
friendly strings that refer to a media item, or folder of media items. Media
source "folders" do not have an intrinsic parent as with filesystem folders,
rather a trail is built as the user navigates "downwards" -- but anything could
theoretically be the parent of anything.

## Worked Examples

### Worked Example 1

Imagine a media folder hierarchy that starts with a choice of resolution (Low or
High). Lets start by specifying a basic folder referring to the URL of the Home
Assistant Media Browser for that folder (via copy and paste of the URL from
another browser window with the folder open):

```yaml
folders:
  - type: ha
    ha:
      url: >-
        /media-browser/browser/app%2Cmedia-source%3A%2F%2Freolink/playlist%2Cmedia-source%3A%2F%2Freolink%2FCAM%7C01J8XAATNH77WE5D654K07KY1F%7C0
```

The result:

![](../images/folders/a1.png 'Folder Hierarchy 1 :size=400')

Now lets include selecting the High resolution folder:

```yaml
folders:
  - type: ha
    ha:
      url: >-
        /media-browser/browser/app%2Cmedia-source%3A%2F%2Freolink/playlist%2Cmedia-source%3A%2F%2Freolink%2FCAM%7C01J8XAATNH77WE5D654K07KY1F%7C0
      # Added below:
      path:
        - matchers:
            - type: title
              title: High resolution
```

The result:

![](../images/folders/a2.png 'Folder Hierarchy 2 :size=400')

The next step is to navigate down to the date folder, parsing the date as we go
(auto-detecting the format):

```yaml
folders:
  - type: ha
    ha:
      url: >-
        /media-browser/browser/app%2Cmedia-source%3A%2F%2Freolink/playlist%2Cmedia-source%3A%2F%2Freolink%2FCAM%7C01J8XAATNH77WE5D654K07KY1F%7C0
      path:
        - matchers:
            - type: title
              title: High resolution
        # Added below:
        - parsers:
            - type: startdate
```

The result:

![](../images/folders/a3.png 'Folder Hierarchy 3 :size=400')

The final step is to navigate down to the media item themselves, automatically parsing the time out of them:

```yaml
folders:
  - type: ha
    ha:
      url: >-
        /media-browser/browser/app%2Cmedia-source%3A%2F%2Freolink/playlist%2Cmedia-source%3A%2F%2Freolink%2FCAM%7C01J8XAATNH77WE5D654K07KY1F%7C0
      path:
        - matchers:
            - type: title
              title: High resolution
        - parsers:
            - type: startdate
        # Added below:
        - parsers:
            - type: startdate
```

The final result:

![](../images/folders/a4.png 'Folder Hierarchy 2 :size=400')

### Worked Example 2

Imagine a media folder hierarchy that contains directories named after rooms
(e.g. `Office`) and where the filenames in those directories contain both the
date and the time in a complex format (e.g. `Foscam
C1-20250507-171758-1746631078004-3.mp4`, where the date is the first numeric 8
digits after a `-` and the time is following 6 numeric digits after an
additional `-`).

The first step is to match all sub-directories. No parsing needs to be done at
this level, since all the details that need to be parsed are contained within
the filename in the next level.

```yaml
folders:
  - type: ha
    id: my-folder
    ha:
      url: >-
        /media-browser/browser/app%2Cmedia-source%3A%2F%2Fmedia_source
      path:
        # Match everything, parse nothing.
        - {}
```

The result:

![](../images/folders/b1.png 'Folder Hierarchy 1 :size=400')

The last step is to match all filenames, parsing the date and time out of them.

```yaml
folders:
  - type: ha
    id: my-folder
    ha:
      url: >-
        /media-browser/browser/app%2Cmedia-source%3A%2F%2Fmedia_source
      path:
        - {}
        # At the final level, match everything, parse the date and time.
        - parsers:
            # Use a regexp to extract date and time and parse them using a particular format.
            - type: date
              regexp: \d{8}-\d{6}
              format: yyyyMMdd-HHmmss
```

Alternative, the date and time could be parsed separately, which will produce the same result:

```yaml
folders:
  - type: ha
    id: my-folder
    ha:
      url: >-
        /media-browser/browser/app%2Cmedia-source%3A%2F%2Fmedia_source
      path:
        - {}
        # At the final level, match everything, parse the date and time.
        - parsers:
            # Parse the date from the first 8 numeric characters. The format need
            # not be specified as the 8 digits will be correctly parsed automatically.
            - type: date
              regexp: \d{8}
            - type: date
              # Parse the time from the first hypen-surrounded 6 numeric characters.
              # The format *does* need to be specified as 6 numeric digits is ambiguous.
              regexp: -(?<value>\d{6})-
              format: HHmmss
```

The final result:

![](../images/folders/b2.png 'Folder Hierarchy 2 :size=400')

### Other Examples

See [Folder Examples](../examples.md?id=folders).

## Fully expanded reference

[](common/expanded-warning.md ':include')

```yaml
folders:
  - type: ha
    ha:
      url: https://my-ha-instance.local/media-browser/browser/app%2Cmedia-source%3A%2F%2Ffrigate
      path:
        - id: 'media-source://'
        - matchers:
            - type: title
              regexp: (?<value>.*) resolution
              title: Low
        - parsers:
            - type: date
              format: yyyy/MM/dd
        - parsers:
            - type: startdate
              format: HH:mm:ss
              regexp: 'File (?<value>.*)'
            - type: thumbnail
              regexp: '^(?<value>.+?)(?:_thumb)?\.[^.]+$'
            - type: thumbnail
              value_template: >-
                {{ acc.media.id | regex_replace('\.[^.]+$', '.jpg') }}
  - type: ha
    ha:
      path:
        - id: 'media-source://'
        - matchers:
            - type: template
              value_template: "{{ acc.media.title == now().strftime('%Y/%-m/%d') }}"
        - parsers:
            - type: date
        - matchers:
            - type: date
              since:
                minutes: 1
                hours: 2
                days: 3
                months: 4
                years: 5
```
