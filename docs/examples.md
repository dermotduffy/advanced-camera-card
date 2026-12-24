# Examples

## Cameras

### Multiple cameras

In this example, the card shows two cameras. Scroll between them with the arrow
at the side of the card, or open the camera menu.

[](examples/cameras/multiple-cameras.yaml ':include :type=code')

<details>
  <summary>Screenshot</summary>

![Scrolling to the next camera, then choosing a camera from the menu](https://media.card.camera/examples/cameras/multiple-cameras.avif)

</details>

### Frigate camera without a `camera_entity`

In this example, there is no Home Assistant entity linked to the camera, just a `frigate` camera name:

```yaml
type: custom:advanced-camera-card
cameras:
  - frigate:
      camera_name: office
    live_provider: go2rtc
```

### A go2rtc stream without a `camera_entity`

In this example, there is no Home Assistant entity linked to the camera, just a `go2rtc` stream.

```yaml
type: custom:advanced-camera-card
cameras:
  - live_provider: go2rtc
    go2rtc:
      stream: office
      url: https://my.go2rtc.url:1984
```

> [!WARNING]
> Browsers will reject [mixed content](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Mixed_content): if you access Home Assistant over `https`, you must also put `go2rtc` behind `https` and use that in the `url` parameter. Alternatively, install
> [hass-web-proxy-integration](https://github.com/dermotduffy/hass-web-proxy-integration): the card then [proxies](./configuration/cameras/README.md?id=proxy) an `http` `url` (e.g. `http://my-go2rtc:1984`) through Home Assistant. Either way, you may need to set `api.origin: '*'` in your go2rtc configuration.

### Static images

This example fetches a static image every 10 seconds (in this case the latest image saved on the Frigate server for a given camera).

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
view:
  default: image
image:
  src: https://my-frigate-server/api/living_room/latest.jpg
  refresh_seconds: 10
```

### Battery-powered cameras

This example limits how often a battery-powered camera is woken up. The live stream still plays as normal: only what the card shows while it starts changes.

- `lazy_unload` stops the stream whenever the camera is out of sight, and the card saves the last frame just before it stops.
- When the camera is shown again, that preserved frame is shown while the stream loads, instead of waking the camera to retrieve a fresh snapshot. The [status bar](configuration/status-bar.md?id=available-items) shows when the preserved frame was captured.
- `refresh_seconds: 0` keeps that frame up until the stream plays, instead of replacing it with a snapshot every second. A snapshot is fetched only when there is no frame younger than `preserve_frame_seconds` (e.g. after the page is reloaded).

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.front_door
    live_provider: ha

    # The placeholder image shown while the live view loads.
    image:
      # Show a frame up to 10 mins old.
      preserve_frame_seconds: 600

      # Don't refresh the placeholder image.
      refresh_seconds: 0
live:
  lazy_unload:
    - unselected
    - hidden
```

See [`preserve_frame_seconds`](configuration/cameras/live-provider.md?id=image) for more details.

### Using dependent cameras with birdseye

The `birdseye` camera has no events of its own. This example shows the events of
two other cameras when `birdseye` is selected, using
[`dependencies.cameras`](configuration/cameras/README.md?id=dependencies).

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
  - camera_entity: camera.kitchen
  - frigate:
      camera_name: birdseye
    dependencies:
      # Or `all_cameras: true` to show events for every other camera.
      cameras:
        - camera.office
        - camera.kitchen
```

### Remove a camera when an entity state changes

This example removes a camera from the card when an entity is disabled (e.g. a switch controlling power to the camera).

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
  - camera_entity: camera.kitchen
overrides:
  - conditions:
      - condition: state
        entity: switch.kitchen_camera_power
        state: 'off'
    delete:
      - 'cameras[1]'
```

## Custom controls

### Actions on tap

You can add actions to the card to be trigger on `tap`, `double_tap`, `hold`, `start_tap` or `end_tap`.

In this example double clicking the card in any view will cause the card to go
into fullscreen mode, **except** when the view is `live` in which case the
office lights are toggled.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
view:
  actions:
    double_tap_action:
      action: custom:advanced-camera-card-action
      advanced_camera_card_action: fullscreen
live:
  actions:
    entity: light.office_main_lights
    double_tap_action:
      action: toggle
```

### Conditional elements

You can restrict elements to only show for certain
[views](configuration/view.md?id=supported-views) using a
`custom:advanced-camera-card-conditional` element, and control the card itself
with the `custom:advanced-camera-card-action` action. This example shows an icon
that toggles the card fullscreen mode, but only in the `live` view.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
elements:
  - type: custom:advanced-camera-card-conditional
    conditions:
      - condition: view
        views:
          - live
    elements:
      - type: icon
        icon: mdi:fullscreen
        style:
          left: 40px
          top: 40px
        tap_action:
          action: custom:advanced-camera-card-action
          advanced_camera_card_action: fullscreen
```

### State Badges

You can add a state badge to the card showing arbitrary entity states. This
example adds a state badge showing the temperature and hides the label text:

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
elements:
  - type: state-badge
    entity: sensor.office_temperature
    style:
      right: '-20px'
      top: 100px
      color: rgba(0,0,0,0)
      opacity: 0.5
```

![Picture elements temperature example](images/picture-elements-temperature.png 'Picture elements temperature example :size=400')

### Notifications

Show a notification with controls that respond to different interactions. In
this example, tapping the control navigates to the `clips` (media gallery) view
and double-tapping navigates to the `clip` (media player) view.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
elements:
  - type: custom:advanced-camera-card-menu-icon
    icon: mdi:bell
    title: Show notification
    tap_action:
      action: custom:advanced-camera-card-action
      advanced_camera_card_action: notification
      notification:
        heading:
          text: Motion detected
          icon: mdi:motion-sensor
          severity: medium
        text: Motion was detected in the office.
        controls:
          - icon: mdi:filmstrip
            tooltip: View clips (tap) / clip (double-tap)
            actions:
              tap_action:
                action: custom:advanced-camera-card-action
                advanced_camera_card_action: clips
              double_tap_action:
                action: custom:advanced-camera-card-action
                advanced_camera_card_action: clip
            dismiss: false
```

### Responding to key input

In addition to a handful of reconfigurable [built-in keyboard shortcuts](./usage/keyboard-shortcuts.md), `automations` can be used to take any action based on any keyboard input. These examples use [`key` conditions](./configuration/conditions-triggers.md?id=key) to assess keyboard state before taking action.

#### Change to `live` temporarily

In this example, the view will change to `live`, when `Alt+Z` is pressed, and change to the `clips` view `5` seconds later.

```yaml
automations:
  - triggers:
      - trigger: key
        key: z
        alt: true
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: live
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: sleep
        duration:
          s: 5
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: clips
```

#### Change to `live` while key _held_ down

In this example, the view will change to `live`, when `Alt+Z` is _held_ down, and immediately change to `clips` when _released_.

```yaml
automations:
  # Held down: switch to live.
  - triggers:
      - trigger: key
        key: z
        alt: true
        state: down
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: live
  # Released: switch back to clips.
  - triggers:
      - trigger: key
        key: z
        alt: true
        state: up
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: clips
```

## Dashboard

### URL actions

The card can respond to actions in the query string. See [URL Actions](usage/url-actions.md).

> [!NOTE]
> These examples assume the dashboard URL is `https://ha.mydomain.org/lovelace-test/0` .

#### Choosing the camera from a separate picture elements card

In this example, the card will select a given camera when the user navigates from a _separate_ Picture Elements card:

Advanced Camera Card configuration:

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
  - camera_entity: camera.kitchen
```

Picture Elements configuration:

```yaml
type: picture-elements
image: https://demo.home-assistant.io/stub_config/floorplan.png
elements:
  - type: icon
    icon: mdi:cctv
    style:
      top: 22%
      left: 30%
    tap_action:
      action: navigate
      navigation_path: /lovelace-test/0?advanced-camera-card-action.camera_select=camera.office
  - type: icon
    icon: mdi:cctv
    style:
      top: 71%
      left: 42%
    tap_action:
      action: navigate
      navigation_path: /lovelace-test/0?advanced-camera-card-action.camera_select=camera.kitchen
```

![Taking card actions via the URL](images/navigate-picture-elements.gif 'Taking card actions via the URL :size=400')

#### Choosing `clips` view on a named card

This example assumes that one card (of potentially multiple Advanced Camera Cards on the dashboard) is configured with a `card_id` parameter:

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
card_id: main
```

```text
https://ha.mydomain.org/lovelace-test/0?advanced-camera-card-action.main.clips
```

#### Selecting a camera in expanded mode via query string

This URL selects the kitchen camera and shows the card in expanded mode.

```text
https://ha.mydomain.org/lovelace-test/0?advanced-camera-card-action.camera_select=camera.kitchen&advanced-camera-card-action.expand
```

### Cast a dashboard

This example will configure an Advanced Camera Card that can cast a dashboard view to a media player, which has a second Advanced Camera Card in panel mode with a low-latency live provider. See [Dashboard
Casting](usage/casting.md?id=dashboard-casting) for a walkthrough.

#### Source card

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
    live_provider: image
    cast:
      method: dashboard
      dashboard:
        dashboard_path: cast
        view_path: office
```

#### Dashboard configuration

> [!NOTE]
> This dashboard is configured at the path `/cast/` (path referred to in `dashboard_path` above).

```yaml
title: Advanced Camera Card Casting
views:
  - title: Casting
    # This path is referred to in `view_path` above.
    path: office
    # Ensure the video is "maximized" / dashboard in "panel" mode.
    type: panel
    cards:
      - type: custom:advanced-camera-card
        cameras:
          - camera_entity: camera.office
            live_provider: go2rtc
```

## Doorbells and calls

[felipecrs/dahua-vto-on-home-assistant](https://github.com/felipecrs/dahua-vto-on-home-assistant#readme) provides an example on how this card can be used to answer a doorbell in Home Assistant.

![Doorbell example](images/doorbell-example.gif 'Doorbell example :size=400')

### Inbound call on doorbell press

The [`doorbell` profile](configuration/profiles.md?id=doorbell) turns a dashboard into a phone-like ringer when somebody presses the doorbell, by setting [`view.triggers.actions.trigger: call`](configuration/view.md?id=triggers) and auto-discovering [HA `event.*` entities](https://www.home-assistant.io/integrations/event/#device-class) with `device_class: doorbell` on the camera's device (Ring, UniFi Protect, Nest, DoorBird, Reolink, etc.). The intended deployment is a wall-mounted tablet sitting on the dashboard.

The example below uses a Frigate camera
[triggered](configuration/cameras/README.md?id=triggers) by an event from a
doorbell's integration (the card may autodetect the trigger entity on
non-Frigate cameras, depending on the integration).

A doorbell press is instantaneous, so the card synthesizes a ring window from [`view.triggers.event_hold_seconds`](configuration/view.md?id=triggers) (default `30`s) -- long enough for a typical phone-style answer window. `untrigger_delay_seconds` then lingers past that, same as for any stateful trigger.

`triggers.motion`, `triggers.occupancy`, and `triggers.media_events` are off by default -- only the explicit doorbell press triggers the call, so casual motion won't make the card ring.

[](examples/doorbell/inbound-call-on-doorbell-press.yaml ':include :type=code')

<details>
  <summary>Screenshot</summary>

![Ringing when the doorbell is pressed, then answering, unmuting and ending the call](https://media.card.camera/examples/doorbell/inbound-call-on-doorbell-press.avif)

</details>

> [!TIP]
> If your doorbell exposes a `binary_sensor.*` or `switch.*` instead of an `event.*` entity, list it under [`triggers.entities`](configuration/cameras/README.md?id=triggers) on the camera manually. Auto-discovery only covers `event.*` based doorbell entities.

#### With a Zigbee (ZHA / deCONZ) doorbell button

Zigbee buttons connected via ZHA or deCONZ typically don't expose a per-device entity -- they fire raw HA bus events (`zha_event`, `deconz_event`) shared across every Zigbee device on the integration. The `doorbell` profile's auto-discovery doesn't cover this case; reuse the profile (it still wires up `trigger: call` / `untrigger: call` and the ring window) but opt out of auto-discovery per camera and add [`triggers.events`](configuration/cameras/README.md?id=events) with an `event_data` filter to pick out the right device.

You can copy the exact `device_ieee` (ZHA) or `id` (deCONZ) and command values straight out of **Developer tools → Events** in Home Assistant -- listen to the event type, press the doorbell, and use whatever appears in the `data` payload.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.front_door
    live_provider: go2rtc
    go2rtc:
      modes:
        - webrtc
    triggers:
      # Opt out of the profile's `event.*` auto-discovery -- this camera
      # uses an HA bus event instead.
      doorbell: false
      events:
        - event_type: zha_event
          event_data:
            device_ieee: '00:11:22:33:44:55:66:77'
            command: press
profiles:
  - doorbell
```

### Alerting the rest of the house

A wall tablet only helps whoever is standing in front of it. This example uses
the [`call` trigger](configuration/conditions-triggers.md?id=call) to drive an
`input_boolean` that a normal Home Assistant automation can watch, so the rest of
the house "rings" too -- and, crucially, **stops** ringing the moment somebody deals
with the caller.

The card knows things Home Assistant cannot see on its own: whether anyone
actually picked the call up, and whether it was answered or dismissed. Each
phase change gets its own automation.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.front_door
    live_provider: go2rtc
    go2rtc:
      modes:
        - webrtc
profiles:
  - doorbell
automations:
  # It started ringing: ring the rest of the house and light the porch so the
  # visitor is actually visible on camera.
  - triggers:
      - trigger: call
        to: ringing
    actions:
      - action: perform-action
        perform_action: input_boolean.turn_on
        target:
          entity_id: input_boolean.doorbell_ringing
      - action: perform-action
        perform_action: light.turn_on
        target:
          entity_id: light.porch

  # Somebody answered on the tablet: silence every other device immediately.
  # `from: ringing` keeps this from firing when *you* start an outbound call.
  - triggers:
      - trigger: call
        from: ringing
        to: answered
    actions:
      - action: perform-action
        perform_action: input_boolean.turn_off
        target:
          entity_id: input_boolean.doorbell_ringing

  # Nobody picked up, or somebody rejected it: stop ringing, and announce that
  # a visitor was missed.
  - triggers:
      - trigger: call
        from: ringing
        to: idle
    actions:
      - action: perform-action
        perform_action: input_boolean.turn_off
        target:
          entity_id: input_boolean.doorbell_ringing
      - action: perform-action
        perform_action: notify.mobile_app_phone
        data:
          message: Somebody was at the front door and nobody answered.

  # The conversation ended. Only fires for calls that were actually answered,
  # so an unanswered ring never turns the porch light off early.
  - triggers:
      - trigger: call
        from: answered
        to: idle
    actions:
      - action: perform-action
        perform_action: light.turn_off
        target:
          entity_id: light.porch
```

### Doorbells that stop ringing when two-way audio connects

> [!WARNING]
> This example is only relevant to those doorbells with a design flaw
> that prevents the doorbell being rung while a 2-way channel is enabled. This
> means simply watching the stream, when you might _in future_ hold a 2-way
> conversation on that stream, can disable the actual whole point of a doorbell --
> to ring!

The fix is to split the camera:

- A plain, view-only stream you normally watch (with **no** backchannel)
- A second camera carrying the two-way stream, listed as a
  [dependency](configuration/cameras/README.md?id=dependencies) of the first
  camera. The card only engages the two-way stream -- and therefore the
  backchannel -- when you start a call, and automatically drops it again on
  hang-up. The doorbell keeps ringing until you actually choose to answer.

```yaml
type: custom:advanced-camera-card
cameras:
  # The camera you normally watch: a view-only stream you have configured to
  # not have a backchannel, so opening the card does not disturb the doorbell.
  - camera_entity: camera.front_doorbell
    id: doorbell
    live_provider: go2rtc
    go2rtc:
      modes: [webrtc]
      # Stream with NO backchannel source
      stream: front_doorbell
    dependencies:
      # The two-way dependent camera (below) only used during a call
      cameras: [doorbell_2way]
  # The two-way camera. Never watched on its own: the call button engages it as
  # a substream for the duration of a call, then drops it on hang-up.
  - camera_entity: camera.front_doorbell
    id: doorbell_2way
    live_provider: go2rtc
    go2rtc:
      modes: [webrtc]
      # The two-way go2rtc stream (carries the backchannel)
      stream: front_doorbell_2way
    capabilities:
      # This camera exists only to supply the call's two-way audio. Disabling
      # everything except `2-way-audio` keeps it out of the camera menu and the
      # substream selector, while still letting the call button target it.
      disable_except:
        - 2-way-audio
profiles:
  - doorbell
```

> [!IMPORTANT]
> This only works if the _view-only_ stream genuinely has no backchannel source
> in your `go2rtc` config -- otherwise `go2rtc` may still take over the doorbell
> the moment that stream is opened. Test the view-only camera on its own first:
> if the doorbell stops ringing with just that camera configured, that stream is
> the culprit. If you can't produce a clean one-way `go2rtc` stream, try setting
> the view-only camera to `live_provider: ha` (HLS / receive-only WebRTC, which
> never offers a backchannel) instead.

### Driving calls from the menu

By default on-screen controls will appear mid-card to handle a call. Setting
[`live.controls.call.enabled: false`](configuration/live.md?id=call) hides those
controls so the call can be driven via some other mechanism. In this example,
the card is configured to allow calls to be driven from the menu instead.

The single menu `call` button handles the whole call: it starts a call, answers
an inbound ring (hold to reject it instead), and hangs up. It is shown by
default, so only the microphone and audio buttons need enabling below to cover
the full functionality of the (in this example: disabled) call controls.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.front_door
    live_provider: go2rtc
    go2rtc:
      modes:
        - webrtc
profiles:
  - doorbell
live:
  controls:
    call:
      # Hide the on-screen call controls overlay -- the menu drives the call.
      enabled: false
menu:
  # The menu hides during a call by default; keep it visible so its call
  # controls stay reachable.
  auto_hide: []
  buttons:
    # Mutes/unmutes your outbound microphone during a call.
    microphone:
      enabled: true
      type: toggle
    # Mutes/unmutes the inbound (caller's) audio during a call.
    mute:
      enabled: true
```

### Show a call button as in progress

This example shows a spinning ring around the call microphone button while the
office camera's talk session connects, as reported by an entity that is `ready`
once the camera can hear the caller.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
  - camera_entity: camera.kitchen
overrides:
  - conditions:
      - condition: camera
        cameras: [camera.office]
      - condition: microphone
        muted: false
      - condition: state
        entity: sensor.office_talk
        state_not: ready
    merge:
      live.controls.call.buttons.microphone:
        in_progress: true
```

### Trigger fullscreen

The card cannot automatically natively trigger fullscreen mode without the user
clicking, since JavaScript (understandably) prevents random websites from
triggering fullscreen mode without the user having activated it.

This example uses
[hass-browser_mod](https://github.com/thomasloven/hass-browser_mod) with an
automation to trigger a popup. Thanks to
[conorlap@](https://github.com/conorlap) for the following example:

```yaml
alias: >-
  Doorbell Pressed OR Human Detected - Firefox browser full screen video feed
  for 15 seconds
description: ''
triggers:
  - trigger: state
    from: 'off'
    to: 'on'
    entity_id:
      - binary_sensor.frontdoor_person_occupancy
  - trigger: state
    entity_id:
      - binary_sensor.front_door_dahua_button_pressed
    to: 'on'
conditions: []
actions:
  - action: browser_mod.popup
    data:
      size: wide
      timeout: 15000
      content:
        type: custom:advanced-camera-card
        cameras:
          - camera_entity: camera.frontdoor
            live_provider: ha
        menu:
          style: none
        status_bar:
          style: none
    target:
      device_id:
        - d0e93101edfg44y3yt35y5y45y54y
mode: single
```

## Folders

These examples create folders that can be viewed in the
[`media_gallery`](./configuration/media-gallery.md).

> [!TIP]
> Having difficulty configuring your folders? Consult the [Worked
> Examples](./configuration/folders.md?id=worked-examples) in the [`folders`
> documentation](./configuration/folders.md?id=worked-examples).

### Folder within the Home Assistant default root

This example applies a title match against the Home Assistant media root folder
looking for a folder entitled `Frigate`, and shows all items within it (since no
matcher is specified at the lowest level).

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
folders:
  - type: ha
    ha:
      path:
        - matchers:
            - type: title
              title: 'Frigate'
        - {}
```

> [!TIP]
> A path step can also select an exact media item by its `id`, e.g.
> `- id: 'media-source://frigate'`.

### Folder URLs

This example uses the `url` parameter to establish the root of the query. Within
that folder, it looks for a sub-folder that matches the regular expression
`Clips.*`, and within that looks for a folder that matches the regular
expression `Person.*`. The resulting media will be the contents of that folder
(if found).

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
folders:
  - type: ha
    ha:
      url: https://my-ha-instance.local/media-browser/browser/app%2Cmedia-source%3A%2F%2Ffrigate
      path:
        - matchers:
            - type: title
              regexp: 'Clips.*'
        - matchers:
            - type: title
              regexp: 'Person.*'
```

### Folder date parsing and matching

This example parses dates from a folder, and matches only those dates in the
last two days. It then parses times from the media items themselves.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
folders:
  - type: ha
    ha:
      url: >-
        https://my-ha-instance.local/media-browser/browser/app%2Cmedia-source%3A%2F%2Freolink/playlist%2Cmedia-source%3A%2F%2Freolink%2FCAM%7C01J8XHYTNH77WE3C654K03KX1F%7C0
      path:
        # Matches against the "Low resolution" folder.
        - matchers:
            - type: title
              regexp: (?<value>.*) resolution
              title: Low
        # Parses the date out of the next level (auto-detected format).
        - parsers:
            - type: date
          matchers:
            - type: date
              since:
                days: 2
        # Parses the time out of the items themselves (user-specified format).
        - parsers:
            - type: date
              format: 'HH:mm:ss'
```

### Folder thumbnails

Home Assistant does not generate thumbnails for media files, so a folder of
recordings may be shown as a gallery of icons unless the [`thumbnail`
parser](./configuration/folders.md?id=parser-thumbnail) is used to configure
where thumbnail images are.

#### Thumbnail alongside the media

Media and its thumbnail in the same folder, e.g. `front-door.mp4` and
`front-door.jpg`.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
folders:
  - type: ha
    ha:
      # Open HA -> Media, navigate into the desired folder and copy its URL here.
      url: https://my-ha-instance.local/media-browser/browser/app%2Cmedia-source%3A%2F%2Fmedia_source/directory%2Cmedia-source%3A%2F%2Fmedia_source%2Flocal%2Ffront-door
      path:
        - parsers:
            - type: thumbnail
```

#### Thumbnails in a separate directory tree

Media under `my_media` with thumbnails under `my_thumbnails`, e.g.
`my_media/2026-08-28/front-door.mp4` and
`my_thumbnails/2026-08-28/front-door.jpg`. A template rewrites the media source
ID of the media into that of its thumbnail.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
folders:
  - type: ha
    ha:
      url: https://my-ha-instance.local/media-browser/browser/app%2Cmedia-source%3A%2F%2Fmedia_source/directory%2Cmedia-source%3A%2F%2Fmedia_source%2Flocal%2Fmy_media
      path:
        - {}
        - parsers:
            - type: thumbnail
              value_template: >-
                {{ acc.media.id | replace('/my_media/', '/my_thumbnails/') |
                regex_replace('\.[^.]+$', '.jpg') }}
```

See [Parser `thumbnail`](./configuration/folders.md?id=thumbnail-examples) for
other layouts, e.g. thumbnails with a different name, in a subfolder of the
media, or served by a webserver.

### Show a folder as a camera's default media

By default a camera shows its own events / recordings. Setting [`media.type:
folder`](./configuration/cameras/README.md?id=media) instead makes a configured
folder the camera's default media, so its contents drive the timeline and
gallery. This is useful when the camera's interesting media (e.g. detection
clips) only lives in a Home Assistant media folder rather than being exposed as
native events.

The camera references the folder by its `id`. Parsing a `startdate` from each
item lets the timeline place the media in time.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.reolink_doorbell
    media:
      type: folder
      folders:
        - reolink-detections
folders:
  - id: reolink-detections
    type: ha
    ha:
      # Open HA -> Media, navigate into the desired folder and copy its URL here.
      url: https://my-ha-instance.local/media-browser/browser/app%2Cmedia-source%3A%2F%2Freolink/playlist%2Cmedia-source%3A%2F%2Freolink%2FCAM%7C01J8XAATNH77WE5D654K07KY1F%7C0
      path:
        # Match every item in the folder and parse its start time.
        - parsers:
            - type: startdate
          # Optionally keep only some items, e.g. clips whose title mentions a
          # person or vehicle detection.
          # matchers:
          #   - type: title
          #     regexp: Person|Vehicle
```

> [!TIP]
> The card can only show folders that the Home Assistant media browser exposes.
> If your integration lists every recording in one folder, a [`title`
> matcher](./configuration/folders.md?id=matchers) (commented out above) keeps
> only the items you care about.

## Layout and appearance

### Aspect ratios

This example gives the card a fixed `4:3` shape, regardless of the shape of the
camera's video.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
    # Optionally stretch the video to fill the card, rather than fitting the
    # whole video inside it.
    # dimensions:
    #   layout:
    #     fit: fill
dimensions:
  aspect_ratio_mode: static
  aspect_ratio: '4:3'
```

### Convert a landscape camera to a portrait live view

Take the left-hand side (position with x == `0`) and use that as the basis of a `9:16` (i.e. portrait) live view.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
    dimensions:
      aspect_ratio: '9:16'
      layout:
        fit: cover
        position:
          x: 0
```

### Responsive doorbell for a panel dashboard

This example fills a [panel](https://www.home-assistant.io/dashboards/panel/)
dashboard on a wall-mounted tablet, with `y: 0` pinning the media right under
the menu and leaving any letterbox space at the bottom. The menu overlays the
media on small landscape tablets, where the letterbox bars are tiny, and sits
outside it on screens that usually have a bar to spare: in portrait, and on
landscape screens that are at least 700px tall and no wider than 16:9. Portrait
phones get smaller buttons. The thresholds are a rule of thumb for a 16:9 video:
`media_query` measures the whole screen, while a panel card is shorter by the
height of the dashboard header.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.doorbell
    dimensions:
      layout:
        position:
          'y': 0
menu:
  style: overlay
  button_size: 85
overrides:
  - conditions:
      - condition: screen
        media_query: '(orientation: landscape) and (min-height: 700px) and (max-aspect-ratio: 16/9)'
    merge:
      menu:
        style: outside
        button_size: 56
  - conditions:
      - condition: screen
        media_query: '(orientation: portrait)'
    merge:
      menu:
        style: outside
        button_size: 56
  - conditions:
      - condition: screen
        media_query: '(orientation: portrait) and (max-width: 480px)'
    merge:
      menu:
        button_size: 44
```

[](configuration/common/y-key-warning.md ':include')

### Change grid behavior in full screen

This example will always render 5 columns in fullscreen mode in both the live
and media viewer views, and will not enlarge the selected item. The [normal auto-layout behavior](configuration/grid-layout-algorithm.md) will be used outside of fullscreen mode.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
overrides:
  - conditions:
      - condition: fullscreen
        fullscreen: true
      - condition: display_mode
        display_mode: grid
    merge:
      live:
        display:
          grid_columns: 5
          grid_selected_width_factor: 1
      media_viewer:
        display:
          grid_columns: 5
          grid_selected_width_factor: 1
```

### Pre-defining camera zoom and pan

This example changes the default [zoom/pan settings for a camera](./configuration/cameras/README.md?id=layout-configuration) to always zoom in on a given area:

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
    dimensions:
      layout:
        zoom: 3
        pan:
          x: 20
          'y': 80
```

[](configuration/common/y-key-warning.md ':include')

### Different zoom settings in media viewer vs `live`

This example uses different settings for the media viewer and `live` view, by overriding the camera configuration:

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
    dimensions:
      layout:
        zoom: 2
overrides:
  - conditions:
      - condition: view
        views:
          - media
    set:
      'cameras[0].dimensions.layout':
        zoom: 3
        pan:
          x: 100
          'y': 100
# Or turn off zooming in the media viewer altogether.
# media_viewer:
#   zoomable: false
```

### Automatically zoom based on state

This example automatically zooms in and out based on the state of an entity:

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.living_room
    live_provider: go2rtc
automations:
  # Door opens: zoom in.
  - triggers:
      - trigger: state
        entity_id: binary_sensor.door_contact
        to: 'on'
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: ptz_digital
        target_id: camera.living_room
        absolute:
          zoom: 4
          pan:
            x: 38
            'y': 20
  # Door closes: zoom back out.
  - triggers:
      - trigger: state
        entity_id: binary_sensor.door_contact
        to: 'off'
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: ptz_digital
        target_id: camera.living_room
```

![Zoom automation example](images/zoom-automation.gif 'Zoom automation example :size=400')

### Custom border radius

This example shows how to customize the border radius for both the card and buttons to create a cohesive squared-off look:

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
view:
  theme:
    overrides:
      # Set a custom border radius for the card
      '--advanced-camera-card-border-radius': '4px'

      # Match the button border radius to complement the card
      '--advanced-camera-card-button-border-radius': '4px'
```

### Card Mod

This card allows the use of
[card-mod](https://github.com/thomasloven/lovelace-card-mod) to style arbitrary
card contents.

> [!WARNING]
> Card mod relies on the underlying internal DOM structure to style elements -- as such, while its use is possible, it's not officially supported and zero attempt is made to preserve backwards compatability of the internal DOM between any versions. It may look good, but you're on your own!

This example changes the color and removes the padding around a [Picture
Elements state
label](https://www.home-assistant.io/dashboards/picture-elements/#state-label).

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
card_mod:
  style:
    advanced-camera-card-elements $:
      hui-state-label-element $: |
        div {
          padding: 0px !important;
          color: blue;
        }
```

## Live viewing

### Substreams

The card supports configuring 'substreams' (alternative live views) a given
camera through the use of [camera dependencies](configuration/cameras/README.md?id=dependencies).

This example shows two substreams for a single live camera, and uses the 'HD' icon.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
    live_provider: image
    dependencies:
      cameras:
        - office_hd
  - camera_entity: camera.office
    title: Office HD
    live_provider: go2rtc
    id: office_hd
    capabilities:
      disable_except:
        # This camera serves only as a substream.
        - substream
        # Also allow PTZ controls on the substream.
        - ptz
menu:
  buttons:
    substreams:
      icon: mdi:high-definition
```

### Responding to fullscreen

This example will automatically turn on the first configured substream when the
card is put in fullscreen mode, and turn off the substream when exiting
fullscreen mode.

> [!WARNING]
> When fullscreen is entered via a video player's built-in controls (rather than
> the card's fullscreen menu button), automation actions that replace _that_ video
> element (e.g. switching substreams from one video to another) will immediately exit fullscreen (as the browser sees the video the user clicked on be destroyed). See the
> [fullscreen condition](configuration/conditions-triggers.md?id=fullscreen) for details.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
    live_provider: image
    dependencies:
      cameras:
        - office_hd
  - camera_entity: camera.office
    title: Office HD
    live_provider: go2rtc
    id: office_hd
    capabilities:
      disable_except:
        - substream
        # Optionally allow media on this substream.
        - clips
        - recordings
        - reviews
        - snapshots
        # Optionally allow PTZ controls on the substream.
        - ptz
automations:
  # Entering fullscreen: turn the substream on.
  - triggers:
      - trigger: fullscreen
        fullscreen: true
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: substream_on
  # Exiting fullscreen: turn it off again.
  - triggers:
      - trigger: fullscreen
        fullscreen: false
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: substream_off
```

### Human interaction

This example will automatically use a HD live substream when
the mouse cursor interacts with the card.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
    live_provider: image
    dependencies:
      cameras:
        - camera.office_hd
  - camera_entity: camera.office_hd
    live_provider: go2rtc
    capabilities:
      disable_except:
        - substream
        # Also allow PTZ controls on the substream.
        - ptz
automations:
  # On interaction: turn the HD substream on.
  - triggers:
      - trigger: interaction
        interaction: true
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: substream_on
  # Once the interaction lapses: turn it off again.
  - triggers:
      - trigger: interaction
        interaction: false
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: substream_off
```

### Fullscreen with display mode and substream switching

This example adds a custom menu button that switches to single display mode,
activates the HD substream, and enters card fullscreen -- all in a single tap.
An automation restores the grid layout and substream when fullscreen is exited.
This is useful in [grid](configuration/live.md) layouts where the card's
standard fullscreen button would show all cameras rather than a single HD
stream.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
    dependencies:
      cameras:
        - office_hd
  - camera_entity: camera.office_hd
    title: Office HD
    id: office_hd
    capabilities:
      disable_except:
        - substream
live:
  display:
    mode: grid
elements:
  - type: custom:advanced-camera-card-menu-icon
    icon: mdi:fullscreen
    title: Fullscreen HD
    tap_action:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: display_mode_select
        display_mode: single
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: substream_on
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: fullscreen
automations:
  - triggers:
      - trigger: fullscreen
        fullscreen: false
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: substream_off
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: display_mode_select
        display_mode: grid
```

### Video control from menu

Disable the stock video controls and add menu button equivalents.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
live:
  controls:
    builtin: false
media_viewer:
  controls:
    builtin: false
menu:
  buttons:
    play:
      enabled: true
    mute:
      enabled: true
```

### Disable status bar

This example disables the status bar.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
status_bar:
  style: none
```

### Hide menu & controls when viewport width &lt;= 300 (e.g. PIP mode)

This example hides the menu, the next and previous controls, and the
thumbnails when the card is shown in a small window, e.g. picture-in-picture.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
  - camera_entity: camera.kitchen
overrides:
  - conditions:
      - condition: screen
        media_query: '(max-width: 300px)'
    merge:
      menu:
        style: none
      live:
        controls:
          next_previous:
            style: none
          thumbnails:
            mode: none
```

### Trigger `live`

This example changes to `live` when any camera is triggered, and changes back to
the `default` view when it is no longer triggered.

```yaml
type: custom:advanced-camera-card
cameras:
  # This is a Frigate camera which will automatically
  # be triggered when events occur.
  - camera_entity: camera.office
  - camera_entity: camera.kitchen
view:
  triggers:
    show_trigger_status: true
    filter_selected_camera: false
    actions:
      trigger: live
      untrigger: default
```

### Show a camera when a door opens

This example triggers a camera when a door opens or motion is detected and
changes to `live` while the camera is triggered.

```yaml
type: custom:advanced-camera-card
cameras:
  # This is a Frigate camera which will only be triggered
  # by motion entity changes or a door being opened.
  - camera_entity: camera.kitchen
    triggers:
      occupancy: false
      motion: true
      entities:
        - binary_sensor.kitchen_door_opened
      media_events: []
view:
  triggers:
    actions:
      trigger: live
      untrigger: default
```

### Dynamic status bar contents

This example shows an icon and a message on the status bar when a camera is triggered, replacing the existing contents of the status bar through the use of `exclusive`.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
automations:
  # Camera triggered: show the alert.
  - triggers:
      - trigger: triggered
        triggered:
          - camera.office
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: status_bar
        status_bar_action: add
        items:
          - type: custom:advanced-camera-card-status-bar-icon
            icon: mdi:alarm-light
            exclusive: true
          - type: custom:advanced-camera-card-status-bar-string
            string: Intruder detected!
            expand: true
            exclusive: true
            sufficient: true
  # No longer triggered: reset the status bar.
  - triggers:
      - trigger: triggered
        triggered: []
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: status_bar
        status_bar_action: reset
```

![Dynamic Status Messages](images/dynamic-status.gif 'Dynamic Status Messages :size=400')

### Change default view based on HA state

This example changes the default card view from `live` to `image` depending on
the value of the `binary_sensor.alarm_armed` sensor. The override alone will
only change the _default_ when the card next is requested to change to the
default view. By also including the `view.default_reset.entities` parameter, we
ask the card to trigger a card update based on that entity -- which causes it to
use the new overriden default immediately.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
view:
  default: live
  default_reset:
    entities:
      - binary_sensor.alarm_armed
overrides:
  - conditions:
      - condition: state
        entity: binary_sensor.alarm_armed
        state: 'off'
    merge:
      view:
        default: image
```

## Menu

### Menu icons

You can add custom icons to the menu with arbitrary actions. An icon may take a
single action, or a list of actions that are all handled: this example adds an
icon that selects the office camera and changes to the `live` view on `tap`.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.kitchen
  - camera_entity: camera.office
elements:
  - type: custom:advanced-camera-card-menu-icon
    icon: mdi:chair-rolling
    tap_action:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: camera_select
        camera: camera.office
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: live
```

### Menu state icons

You can add custom state icons to the menu to show the state of an entity and
complete arbitrary actions. This example adds an icon that represents the state
of the `light.office_main_lights` entity, that toggles the light on double
click.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
elements:
  - type: custom:advanced-camera-card-menu-state-icon
    entity: light.office_main_lights
    tap_action:
      action: toggle
```

### Show a menu icon based on state

You can have icons conditionally added to the menu based on entity state. This
example shows a state icon for the office lights only while they are on.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
elements:
  - type: conditional
    conditions:
      - condition: state
        entity: light.office_main_lights
        state: 'on'
    elements:
      - type: custom:advanced-camera-card-menu-state-icon
        entity: light.office_main_lights
        tap_action:
          action: toggle
```

### Show a menu icon based on camera triggering

This example adds a menu button to optionally activate a siren when the camera is triggered.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
elements:
  - type: custom:advanced-camera-card-conditional
    elements:
      - type: custom:advanced-camera-card-menu-icon
        icon: mdi:alarm-bell
        title: Activate alarm
        style:
          color: red
        tap_action:
          action: perform-action
          perform_action: homeassistant.toggle
          target:
            entity_id: siren.siren
    conditions:
      - condition: triggered
        triggered:
          - camera.office
```

### Show a menu button as in progress

This example shows a spinning ring around a gate button in the menu while the
gate opens or closes.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.driveway
elements:
  - type: custom:advanced-camera-card-menu-state-icon
    entity: cover.gate
    icon: mdi:gate
    tap_action:
      action: toggle
overrides:
  - conditions:
      - condition: state
        entity: cover.gate
        state: [opening, closing]
    merge:
      'elements[0]':
        in_progress: true
```

### Basic submenu

You can add submenus to the menu -- buttons that when pressed reveal a dropdown
submenu of configurable options.

[](examples/menu/basic-submenu.yaml ':include :type=code')

<details>
  <summary>Screenshot</summary>

![Toggling the lights from the submenu, then entering and leaving fullscreen](https://media.card.camera/examples/menu/basic-submenu.avif)

</details>

### Conditional submenu

This example shows a submenu for each camera, which toggles that camera's
lights, and a state icon for each light that is yellow while it is on. Only the
selected camera's submenu and icons are shown. `permanent: true` keeps them in
view while the menu is closed.

[](examples/menu/conditional-submenu.yaml ':include :type=code')

<details>
  <summary>Screenshot</summary>

![A submenu of lights for each camera](https://media.card.camera/examples/menu/conditional-submenu.avif)

</details>

### `select` submenu

You can easily add a submenu to the menu based on a `select` or `input_select` entity. This example imagines the user has an `input_select` entity configured in their Home Assistant configuration like so:

```yaml
input_select:
  office_scene:
    name: Office Scene Select
    options:
      - scene.office_quiet_scene
      - scene.office_party_scene
    icon: mdi:lightbulb
```

The following will convert this entity into a submenu:

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
elements:
  - type: custom:advanced-camera-card-menu-submenu-select
    entity: input_select.office_scene
```

To override 1 or more individual options (e.g. to set custom icons and titles)

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
elements:
  - type: custom:advanced-camera-card-menu-submenu-select
    icon: mdi:lamps
    entity: input_select.office_scene
    options:
      scene.office_quiet_scene:
        icon: mdi:volume-off
        title: Ssssssh
      scene.office_party_scene:
        icon: mdi:party-popper
        title: Party!
```

### Menu alignment

This example moves the fullscreen button into its own group aligned to the
`left`, enables the `image` button and orders it furthest to the `right`.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
menu:
  alignment: right
  buttons:
    image:
      enabled: true
      priority: 100
    fullscreen:
      alignment: opposing
```

### Change menu position when orientation changes

This example moves the menu to the left of the card when the screen is in
landscape orientation.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
  - camera_entity: camera.kitchen
menu:
  style: overlay
overrides:
  - conditions:
      - condition: screen
        media_query: '(orientation: landscape)'
    merge:
      menu:
        position: left
```

### Change menu style in fullscreen or expanded mode

This example hides the menu in fullscreen mode, so a double tap on the card
enters and leaves fullscreen. In
[expanded mode](configuration/actions/custom/README.md?id=expand) it uses the
`overlay` style, to take advantage of the extra horizontal space of the
dialog/popup.

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
menu:
  style: hidden
view:
  actions:
    double_tap_action:
      action: custom:advanced-camera-card-action
      advanced_camera_card_action: fullscreen
overrides:
  - conditions:
      - condition: fullscreen
        fullscreen: true
    merge:
      menu:
        style: none
  - conditions:
      - condition: expand
        expand: true
    merge:
      menu:
        style: overlay
```

## PTZ

### PTZ control

If you're using a non-Frigate camera, or Frigate itself does not support the PTZ
controls on your camera but Home Assistant does, you can still manually
configure actions for the card to perform for each PTZ control:

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
    ptz:
      actions_left:
        action: perform-action
        perform_action: homeassistant.toggle
        target:
          entity_id: switch.camera_move_left
```

See the full [Camera PTZ Configuration](./configuration/live.md?id=ptz) for more information.

### Disable PTZ controls in the Home Assistant Companion App

This example disables the PTZ controls when the card is viewed on the Companion app:

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
overrides:
  - conditions:
      - condition: user_agent
        companion: true
    set:
      live.controls.ptz.mode: 'off'
```
