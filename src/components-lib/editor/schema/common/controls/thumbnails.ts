import {
  THUMBNAIL_SIZE_MAX,
  THUMBNAIL_SIZE_MIN,
} from '../../../../../config/schema/common/controls/thumbnails';
import type { HAFormExpandableSchema, HAFormSchema } from '../../../../../ha/types';
import { localize } from '../../../../../localize/localize';
import { createAspectRatioField } from '../aspect-ratio';
import { createGrid } from '../grid';
import { createNumberSelector, createSelectSelector } from '../selectors';

/**
 * Get the schema for a thumbnails control group.
 * @param options Whether to include the carousel fields.
 * @returns The form schema for the group.
 */
export const getThumbnailsSchema = (options?: {
  includeCarouselFields?: boolean;
}): HAFormExpandableSchema => {
  const sizeField: HAFormSchema = {
    name: 'size',
    label: localize('config.common.controls.thumbnails.size'),
    selector: createNumberSelector({
      min: THUMBNAIL_SIZE_MIN,
      max: THUMBNAIL_SIZE_MAX,
    }),
  };

  const aspectRatioField = createAspectRatioField(
    localize('config.common.controls.thumbnails.aspect_ratio'),
  );

  const thumbnailStyleField: HAFormSchema = {
    name: 'style',
    label: localize('config.common.controls.thumbnails.style'),
    selector: createSelectSelector([
      {
        value: 'auto',
        label: localize('config.common.controls.thumbnails.styles.auto'),
      },
      {
        value: 'plain',
        label: localize('config.common.controls.thumbnails.styles.plain'),
      },
      {
        value: 'overlay',
        label: localize('config.common.controls.thumbnails.styles.overlay'),
      },
      {
        value: 'hover',
        label: localize('config.common.controls.thumbnails.styles.hover'),
      },
      {
        value: 'panel',
        label: localize('config.common.controls.thumbnails.styles.panel'),
      },
    ]),
  };

  const orderField: HAFormSchema = {
    name: 'order',
    label: localize('config.common.controls.thumbnails.order'),
    selector: createSelectSelector([
      {
        value: 'oldest-first',
        label: localize('config.common.controls.thumbnails.orders.oldest-first'),
      },
      {
        value: 'newest-first',
        label: localize('config.common.controls.thumbnails.orders.newest-first'),
      },
    ]),
  };

  const schema: HAFormSchema[] = [];
  if (options?.includeCarouselFields) {
    // Where the thumbnails go and how big they are: both describe the space
    // they take up.
    schema.push(
      createGrid([
        {
          name: 'mode',
          label: localize('config.common.controls.thumbnails.mode'),
          selector: createSelectSelector([
            {
              value: 'none',
              label: localize('config.common.controls.thumbnails.modes.none'),
            },
            {
              value: 'above',
              label: localize('config.common.controls.thumbnails.modes.above'),
            },
            {
              value: 'below',
              label: localize('config.common.controls.thumbnails.modes.below'),
            },
            {
              value: 'left',
              label: localize('config.common.controls.thumbnails.modes.left'),
            },
            {
              value: 'right',
              label: localize('config.common.controls.thumbnails.modes.right'),
            },
          ]),
        },
        sizeField,
      ]),
    );
    // How the thumbnails are presented: the details on each, their shape and
    // their order.
    schema.push(createGrid([thumbnailStyleField, aspectRatioField, orderField]));
  } else {
    schema.push(sizeField);
    schema.push(createGrid([thumbnailStyleField, aspectRatioField]));
  }
  schema.push(
    createGrid([
      {
        name: 'show_favorite_control',
        label: localize('config.common.controls.thumbnails.show_favorite_control'),
        selector: { boolean: {} },
      },
      {
        name: 'show_timeline_control',
        label: localize('config.common.controls.thumbnails.show_timeline_control'),
        selector: { boolean: {} },
      },
      {
        name: 'show_download_control',
        label: localize('config.common.controls.thumbnails.show_download_control'),
        selector: { boolean: {} },
      },
      {
        name: 'show_review_control',
        label: localize('config.common.controls.thumbnails.show_review_control'),
        selector: { boolean: {} },
      },
      {
        name: 'show_info_control',
        label: localize('config.common.controls.thumbnails.show_info_control'),
        selector: { boolean: {} },
      },
    ]),
  );
  return {
    name: 'thumbnails',
    type: 'expandable',
    title: localize('config.common.controls.thumbnails.editor_label'),
    icon: 'mdi:image-text',
    schema,
  };
};
