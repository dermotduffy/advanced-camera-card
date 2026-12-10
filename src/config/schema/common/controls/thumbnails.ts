import { z } from 'zod';

import { aspectRatioSchema } from '../aspect-ratio';

export const THUMBNAIL_SIZE_MIN = 75;
export const THUMBNAIL_SIZE_DEFAULT = 100;
export const THUMBNAIL_SIZE_MAX = 300;

const thumbnailStyleSchema = z.enum(['auto', 'plain', 'overlay', 'hover', 'panel']);
export type ThumbnailStyle = z.infer<typeof thumbnailStyleSchema>;

const thumbnailOrderSchema = z.enum(['oldest-first', 'newest-first']);
export type ThumbnailOrder = z.infer<typeof thumbnailOrderSchema>;

export const thumbnailsControlBaseDefaults = {
  aspect_ratio: [1, 1],
  size: THUMBNAIL_SIZE_DEFAULT,
  style: 'auto' as const,
  show_favorite_control: true,
  show_timeline_control: false,
  show_download_control: false,
  show_review_control: true,
  show_info_control: true,
};

// Configuration for the actual rendered thumbnail.
export const thumbnailsControlBaseSchema = z.object({
  aspect_ratio: aspectRatioSchema.default(thumbnailsControlBaseDefaults.aspect_ratio),
  size: z
    .number()
    .min(THUMBNAIL_SIZE_MIN)
    .max(THUMBNAIL_SIZE_MAX)
    .default(thumbnailsControlBaseDefaults.size),
  style: thumbnailStyleSchema.default(thumbnailsControlBaseDefaults.style),
  show_favorite_control: z
    .boolean()
    .default(thumbnailsControlBaseDefaults.show_favorite_control),
  show_timeline_control: z
    .boolean()
    .default(thumbnailsControlBaseDefaults.show_timeline_control),
  show_download_control: z
    .boolean()
    .default(thumbnailsControlBaseDefaults.show_download_control),
  show_review_control: z
    .boolean()
    .default(thumbnailsControlBaseDefaults.show_review_control),
  show_info_control: z
    .boolean()
    .default(thumbnailsControlBaseDefaults.show_info_control),
});
export type ThumbnailsControlBaseConfig = z.infer<typeof thumbnailsControlBaseSchema>;

export const thumbnailsControlDefaults = {
  ...thumbnailsControlBaseDefaults,
  mode: 'right' as const,
  order: 'oldest-first' as const,
};

export const thumbnailsControlSchema = thumbnailsControlBaseSchema.extend({
  mode: z
    .enum(['none', 'above', 'below', 'left', 'right'])
    .default(thumbnailsControlDefaults.mode),
  order: thumbnailOrderSchema.default(thumbnailsControlDefaults.order),
});
export type ThumbnailsControlConfig = z.infer<typeof thumbnailsControlSchema>;
