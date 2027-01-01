# `automations`

Automatically run [actions](actions/README.md) in response to
[triggers](conditions-triggers.md), optionally gated by [conditions](conditions-triggers.md).

> [!TIP]
> To change configuration conditionally, use [overrides](overrides.md) instead.

An automation has three parts, mirroring a Home Assistant automation:

- **`triggers:`** are the momentary occurrences that start the automation
  (required). Multiple triggers are independent: any one firing runs the
  automation (an implicit "or").
- **`conditions:`** are ongoing predicates checked the instant a trigger fires;
  they must _all_ hold for `actions` to run (optional).
- **`actions:`** are what runs when a trigger fires and the conditions hold
  (required).

```yaml
automations:
  - triggers:
      - [trigger]
    conditions:
      - [condition]
    actions:
      - [action]
```

| Option       | Default | Description                                                                                                                                   |
| ------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `triggers`   |         | A list of [triggers](conditions-triggers.md) that initiate the automation. At least one is required.                                          |
| `conditions` |         | An optional list of [conditions](conditions-triggers.md) that must _all_ evaluate `true` at the instant a trigger fires for `actions` to run. |
| `actions`    |         | A list of [actions](actions/README.md) run when a trigger fires and the conditions hold (or no conditions are configured).                    |

## Leaving the dashboard tab

> [!WARNING]
> Home Assistant disconnects the card when the user leaves the dashboard tab. As
> such, automations stop, and start afresh when the user returns. Anything that
> happened in between is ignored, a `for` time that had started is lost, and
> [`triggered`](conditions-triggers.md?id=triggered) automations run again for a
> camera that is still triggered. By default, the same happens once Home
> Assistant has been hidden for 5 minutes (e.g. in a background browser tab). For
> anything that must always run, use a [Home Assistant
> automation](https://www.home-assistant.io/docs/automation/) instead.

To act on the state of an entity when the user returns, add an
[`initialized`](conditions-triggers.md?id=initialized) trigger and check the state
with a condition. This example runs when the door opens, and also each time that
the card starts or the user returns while the door is open:

```yaml
automations:
  - triggers:
      - trigger: state
        entity: binary_sensor.front_door
        to: 'on'
      - trigger: initialized
    conditions:
      - condition: state
        entity: binary_sensor.front_door
        state: 'on'
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: camera_select
        camera: camera.front_door
```

# Fully expanded reference

[](common/expanded-warning.md ':include')

```yaml
automations:
  - triggers:
      - trigger: state
        entity_id: binary_sensor.front_door
        to: 'on'
    conditions:
      - condition: fullscreen
        fullscreen: true
    actions:
      - action: custom:advanced-camera-card-action
        advanced_camera_card_action: substream_on
```
