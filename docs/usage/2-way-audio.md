# 2-way Audio

This card supports 2-way audio (e.g. transmitting audio from a microphone to a
suitably equipped camera). In general, due to the myriad of different cameras,
security requirements and browser limitations getting 2-way to work may be
challenging.

## Requirements

### Environmental requirements

- Must have a camera that supports audio out (otherwise what's the point!)
- Must be accessing your Home Assistant instance over `https`. The browser will enforce this.

Outbound audio always travels on its own WebRTC connection, regardless of what
mode is carrying the video, so the browser must be able to reach the camera's
WebRTC server even when the video plays over HLS. 2-way audio is available with
the following live providers.

### With the `go2rtc` live providers

- Camera must be supported by `go2rtc` for 2-way audio (see [supported cameras](https://github.com/AlexxIT/go2rtc#two-way-audio)).
- The camera's `go2rtc` stream must be known to the card, either:
  - From Frigate: must be running at least [Frigate integration `v5.12.0`](https://github.com/blakeblackshear/frigate-hass-integration/releases/tag/v5.12.0).
  - Or set explicitly with `cameras[].go2rtc.url` and `cameras[].go2rtc.stream`.
- The browser must be able to reach `go2rtc` over WebRTC. Away from home this
  may need a TURN server, see [`go2rtc` WebRTC fails away from
  home](../troubleshooting.md?id=go2rtc-webrtc-fails-away-from-home).

If your setup supports 2-way audio but detection is intermittent on load:

- Increase `cameras[].go2rtc.metadata_fetch_timeout_seconds`.
- Or force the capability with `cameras[].capabilities.force: ['2-way-audio']`.

If detection never succeeds for a camera, the `go2rtc` stream itself may not
offer 2-way audio -- see
[`go2rtc` live provider configuration](../configuration/cameras/live-provider.md?id=go2rtc).

Detection requires `go2rtc` to connect to the camera, so a successful result is
cached by the card for 5 minutes rather than detected again every time the card
loads. Reload your browser after changing the `go2rtc` configuration to have the
card detect changes immediately.

### With the `ha` live provider

The card uses Home Assistant's own two-way audio support (Home Assistant
`2026.11` and later), through its camera WebRTC API. Home Assistant reports a
camera as able to talk, and the card offers the call button, when all of these
hold:

- The _Two-way audio_ preview is enabled under _Settings_ → _System_ → _Labs_.
- The camera's integration declares two-way audio for it (at the time of
  writing, for example, Reolink cameras over RTSP, Matter cameras and Ring
  cameras).
- The camera offers WebRTC, natively or through a WebRTC provider such as
  `go2rtc`. The video itself may still play over HLS.

This applies to every camera that uses the `ha` live provider, including the
default `auto` provider for a camera with a `camera_entity`. Unlike Home
Assistant's own talk button, which reconnects its video to add the microphone,
the card carries the microphone on a connection of its own, opened only for the
duration of a call. This improves compatibility with devices that only support
a single audio backchannel. The card reads the camera's capability when it
loads: reload the dashboard after changing the Labs preview.

## Example configuration

```yaml
type: custom:advanced-camera-card
cameras:
  - camera_entity: camera.office
    live_provider: go2rtc
    go2rtc:
      modes:
        - webrtc
      # Optional: For slower cameras increase timeout (default: 2)
      metadata_fetch_timeout_seconds: 10
```

## Usage

Two-way audio is driven by the **call** menu button (a phone icon). It is
enabled by default and appears in the `live` view whenever the selected camera
-- or one of its [dependencies](../configuration/cameras/README.md?id=dependencies)
-- supports 2-way audio.

- Tap the call button to start an **outbound** call. An on-screen overlay
  appears with controls to mute/unmute the microphone, mute/unmute the inbound
  audio, and end the call. When more than one 2-way-audio camera is available
  the button becomes a submenu with one entry per camera.
- **Inbound** calls (started by a
  [`view.triggers.actions.trigger: call`](../configuration/view.md?id=trigger-action-configuration)
  trigger -- e.g. a doorbell) open the overlay in a ringing state with only
  two buttons: a red **Reject** and a green **Answer**.
- The **call** menu button itself tracks the call state: tap it to start or
  answer a call and to hang up an active one, and while an inbound call is
  ringing **hold** it to reject. This lets you drive the whole call from the
  menu when the standard call controls are hidden with
  [`live.controls.call.enabled: false`](../configuration/live.md?id=call) -- see
  [Driving calls from the menu](../examples.md?id=driving-calls-from-the-menu).
- When a call is answered (outbound calls are answered by definition) the
  inbound audio is unmuted automatically, so the caller can be heard. The
  microphone stays muted by default (push-to-talk) -- tap the microphone button
  in the overlay to speak. Both behaviors are configurable via
  [`live.microphone.auto_unmute`](../configuration/live.md?id=microphone) and
  [`live.auto_unmute`](../configuration/live.md).
- The camera loads _without_ the microphone connected, unless the
  [`always_connected`](../configuration/live.md?id=microphone) microphone option
  is set to `true`. Starting a call opens a separate connection that carries your
  voice to the camera; ending the call closes it. The camera's audio input is
  therefore occupied only while a call is in progress, leaving it free for other
  applications the rest of the time. Expect under half a second between starting
  a call and being audible on a local network, and a little more remotely. The
  video keeps playing throughout.
- While connecting, the call or answer button pressed shows a spinning ring, and
  the call controls appear once successfully connected.
- The browser asks for microphone permission when a call needs it. How often it
  asks depends on the browser: Chrome remembers the choice for the site, Safari
  asks once per page load, and Firefox asks for every call unless _Remember this
  decision_ is ticked. Set
  [`always_connected`](../configuration/live.md?id=microphone) to `true` to be
  asked once at card load instead.
- While a call is in progress the card locks disruptive actions (camera and
  substream changes, casting, reload, etc.) so an accidental tap, swipe, or
  button press doesn't cut the call off. Set
  [`live.controls.call.lock`](../configuration/live.md?id=call) to `false` to
  disable this.
- End the call with the overlay's end-call button. When the call ends the
  microphone and inbound audio are muted again, and the microphone is
  disconnected. The exception is
  [`always_connected`](../configuration/live.md?id=microphone), which holds the
  microphone connected for as long as the card is running.

Calls can also be controlled programmatically with the
[`call_start`](../configuration/actions/custom/README.md?id=call_start),
[`call_answer`](../configuration/actions/custom/README.md?id=call_answer), and
[`call_end`](../configuration/actions/custom/README.md?id=call_end) actions --
for example, from an [automation](../configuration/automations.md) that fires
when a doorbell sensor triggers. The [`call` condition](../configuration/conditions-triggers.md?id=call)
can be used to show or hide elements while a call is in progress.

### Call lifecycle

The diagram below traces a call from start to finish:

![Call lifecycle sequence diagram](../images/call-sequence.svg ':size=600')

## Talking with a single tap

By default, two taps are needed to speak: start (or answer) the call so you can
hear, then unmute the microphone via the in-call overlay so you can be heard.
This push-to-talk default keeps the microphone muted until you explicitly choose
to speak.

To collapse that to a single tap, unmute the microphone automatically when a
call is answered:

```yaml
live:
  microphone:
    auto_unmute: ['call']
```

For outbound calls the microphone opens the moment the call starts; for inbound
calls it opens the moment you press the green answer button. Leave
[`auto_unmute`](../configuration/live.md?id=microphone) empty (the default) to
always start muted regardless.

## Half-duplex cameras

Some cameras cannot talk and listen at the same time: while they play your
voice they silence their own microphone (like a walkie-talkie). With such a
camera the default behavior works poorly -- a muted microphone still sends
silence, which the camera may treat as you talking, so you never hear it.

Set the microphone to half-duplex mode:

```yaml
live:
  microphone:
    mode: half_duplex
```

The call overlay then becomes a talk button, shown on the selected camera as
soon as it supports 2-way audio -- no need to start a call first:

- **Hold** the talk button to talk, and release it to stop. The first press opens the call,
  which may take a moment (and the browser may ask for microphone permission);
  the overlay shows _Connecting…_ meanwhile. The call then stays open, so later
  presses are instant.
- While you talk, nothing is played from the camera (it could only be the end of
  your own words) and the overlay shows _Talking_.
- When you release, the overlay shows _Switching…_ for
  [`listen_delay_seconds`](../configuration/live.md?id=half_duplex) (1.5 seconds
  by default) while the camera switches back, then _Listening_ as its audio
  returns. If you had muted the camera yourself it stays muted. A call answered
  while you talk is unmuted per
  [`live.auto_unmute`](../configuration/live.md?id=live) only then.
- **Nothing** is sent to the camera while you are not talking: the connection is
  kept open (so no renegotiation is needed) but the microphone is detached from
  it entirely, rather than sending silence.
- Talking is limited to
  [`talk_limit_seconds`](../configuration/live.md?id=half_duplex) (60 by
  default) at a time. A countdown appears for the last 10 seconds, and the
  microphone is muted automatically at the limit -- release and press again to
  carry on.
- End the call with the red button (or `Escape`) to free the camera and release
  the microphone. Navigating away from the camera ends it too.
- While the call is open the card is locked as for any call (see
  [`live.controls.call.lock`](../configuration/live.md?id=call)), so swiping to
  another camera needs the call to be ended first. Set `lock: false` to allow
  it: moving to another camera then simply ends the call.
- Prefer a press-to-start, press-to-stop button? Set
  [`half_duplex.type: toggle`](../configuration/live.md?id=half_duplex).

The menu [`microphone`](../configuration/menu.md) button and the
[`microphone_unmute`](../configuration/actions/custom/README.md?id=microphone_unmute)
/ [`microphone_mute`](../configuration/actions/custom/README.md?id=microphone_mute)
actions behave the same way, so a hardware button or a
[`key` trigger](../configuration/conditions-triggers.md?id=key) can be used to
talk too. For example, to talk while the space bar is held:

```yaml
automations:
  - triggers:
      - trigger: key
        key: ' '
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: microphone_unmute
  - triggers:
      - trigger: key
        key: ' '
        state: up
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: microphone_mute
```

To use half-duplex mode for one camera only, set it with an
[override](../configuration/overrides.md):

```yaml
overrides:
  - conditions:
      - condition: camera
        cameras:
          - camera.garage
    set:
      live.microphone.mode: half_duplex
```

If talking fails, the card explains why, as for any call (e.g. microphone
permission denied, a page not served over HTTPS, or a camera stream with no
audio backchannel).
