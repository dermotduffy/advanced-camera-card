# Templates

Templates may be used in a certain places to allow template values (if present)
to be dynamically replaced. This allows a variety of Home Assistant data, and
Advanced Camera Card data, to be accessible. Templates may be used in:

- [Actions / Automations](./actions/README.md)
- [Folder Media Matchers](./folders.md?id=matchers)

> [!NOTE]
> Templates substitute into action _values_ (e.g. a `camera` or `message`), not
> into the action _type_. The type discriminator (`action` and
> `advanced_camera_card_action`) must be a literal (as in Home Assistant
> itself).

## Stock Templates

The Advanced Camera Card uses
[ha-nunjucks](https://github.com/Nerwyn/ha-nunjucks) to process templates.
Consult its documentation for the wide variety of different template values
supported.

> [!NOTE]
> To keep the card lightweight, some template features are not available. If a
> template feature you need is missing,
> [open an issue](https://github.com/dermotduffy/advanced-camera-card/issues) to
> request it.

For example, this action passes the state of the `light.office_main_lights` entity
to a fictitious `homeassistant.service` action:

```yaml
tap_action:
  action: perform-action
  perform_action: homeassistant.service
  data:
    key: '{{ hass.states["light.office_main_lights"].state }}'
```

## Custom Templates

Custom template values must be prefixed with `acc`.

| Template | Replaced with                                     |
| -------- | ------------------------------------------------- |
| `camera` | The currently selected camera.                    |
| `view`   | The current [view](./view.md?id=supported-views). |
| `config` | The current card configuration.                   |

For example, this action passes the currently selected camera and view to a
fictitious `homeassistant.service` action:

```yaml
tap_action:
  action: perform-action
  perform_action: homeassistant.service
  data:
    camera: '{{ acc.camera }}'
    view: '{{ acc.view }}'
```

### Media Matching

If templates are used for [Folder Media Matching](./folders.md?id=matchers) or
for the [folder `thumbnail` parser](./folders.md?id=parser-thumbnail) an
additional `media` variable is available with these properties:

Media template values must be prefixed with `acc.media`.

| Template    | Replaced with                                                                                                  |
| ----------- | -------------------------------------------------------------------------------------------------------------- |
| `id`        | The Home Assistant media source ID of the media, e.g. `media-source://media_source/local/front-door/clip.mp4`. |
| `title`     | The media title being matched.                                                                                 |
| `is_folder` | Whether the media item is a folder that may be expanded (vs a single media item).                              |

### Triggers

When an action runs from an [automation](./automations.md), a top-level
`trigger` variable describes what fired it (as in native Home Assistant
actions), including the state before and after the change. Its fields depend on
the kind of trigger.

The stock `state` and `numeric_state` [triggers](./conditions-triggers.md) carry
Home-Assistant-faithful entity data (a subset of Home Assistant's own [trigger
data](https://www.home-assistant.io/docs/automation/templating/#available-trigger-data):
the card does not currently surface `id`, `idx`, `for`, `attribute`, `above` /
`below` or `alias`, so [request](https://github.com/dermotduffy/advanced-camera-card/issues)
if you need more). The `template` trigger has no entity, so it carries only
`trigger.platform` (`template`).

| Template             | Replaced with                                                                                                                                              |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `trigger.platform`   | The trigger platform (`state` or `numeric_state`).                                                                                                         |
| `trigger.entity_id`  | The entity that triggered (also available as `trigger.entity`).                                                                                            |
| `trigger.from_state` | The full Home Assistant [state object](https://www.home-assistant.io/docs/configuration/state_object/) before the change, e.g. `trigger.from_state.state`. |
| `trigger.to_state`   | The full Home Assistant state object after the change, e.g. `trigger.to_state.state` or `trigger.to_state.attributes.<name>`.                              |

The card-specific [triggers](./conditions-triggers.md) (e.g. `camera`, `view`, `config`)
carry the card state before and after the change:

| Template           | Replaced with                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------ |
| `trigger.platform` | `acc` for card-specific triggers.                                                                      |
| `trigger.type`     | The card trigger kind (e.g. `camera`, `view`, `config`).                                               |
| `trigger.from_acc` | The card state before the change, with `camera`, `view` and `config` (e.g. `trigger.from_acc.camera`). |
| `trigger.to_acc`   | The card state after the change, with `camera`, `view` and `config` (e.g. `trigger.to_acc.camera`).    |

For example, this [automation](./automations.md) passes the camera before and after
a camera change to a fictitious `homeassistant.service` action:

```yaml
automations:
  - triggers:
      - trigger: camera
    actions:
      - action: perform-action
        perform_action: homeassistant.service
        data:
          from_camera: '{{ trigger.from_acc.camera }}'
          to_camera: '{{ trigger.to_acc.camera }}'
```
