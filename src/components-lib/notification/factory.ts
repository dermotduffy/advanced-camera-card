import type {
  Notification,
  NotificationContextItem,
  NotificationDetail,
} from '../../config/schema/actions/types.js';
import type { Link } from '../../config/schema/common/link.js';
import { getContextFromError } from '../../utils/error-context.js';

const DEFAULT_ERROR_ICON = 'mdi:alert';

export interface NotificationOptions {
  heading?: NotificationDetail;
  icon?: string;
  link?: Link;
  metadata?: NotificationDetail[];
  context?: NotificationContextItem;
  in_progress?: boolean;
}

export const createNotificationFromText = (
  text: string,
  options?: NotificationOptions,
): Notification => ({
  ...(options?.heading && { heading: options.heading }),
  body: {
    text,
    ...((options?.icon || !options?.heading) && {
      icon: options?.icon ?? DEFAULT_ERROR_ICON,
    }),
  },
  ...(options?.metadata && { metadata: options.metadata }),
  ...(options?.link && { link: options.link }),
  ...(options?.context && {
    context: [options.context],
  }),
  ...(options?.in_progress !== undefined && { in_progress: options.in_progress }),
});

export const getErrorText = (error: NonNullable<unknown>): string =>
  typeof error === 'object' && 'message' in error
    ? String(error.message)
    : typeof error === 'object'
      ? JSON.stringify(error)
      : String(error);

export const createNotificationFromError = (
  error: NonNullable<unknown>,
  options?: NotificationOptions,
): Notification => {
  const text = getErrorText(error);
  const context = options?.context ?? getContextFromError(error) ?? undefined;

  return createNotificationFromText(text, {
    ...options,
    context,
    heading: options?.heading
      ? { icon: DEFAULT_ERROR_ICON, severity: 'high', ...options.heading }
      : undefined,
  });
};
