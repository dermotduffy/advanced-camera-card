import { sub } from 'date-fns';

import type { ConditionState } from '../../../condition-trigger/conditions/types';
import type {
  DateMatcher,
  Matcher,
  StartDateMatcher,
  TemplateMatcher,
  TitleMatcher,
} from '../../../config/schema/folders';
import type {
  BrowseMediaMetadata,
  RichBrowseMedia,
} from '../../../ha/browse-media/types';
import type { HomeAssistant } from '../../../ha/types';
import { regexpExtract } from '../../../utils/regexp-extract';
import type { TemplateRenderer } from '../../templates';
import { getTemplateMediaData } from './template-media-data';
import { REGEXP_GROUP_VALUE_KEY } from './types';

export class MediaMatcher {
  private _templateRenderer: TemplateRenderer;

  constructor(templateRenderer: TemplateRenderer) {
    this._templateRenderer = templateRenderer;
  }

  public match(
    hass: HomeAssistant,
    media: RichBrowseMedia<BrowseMediaMetadata>,
    options?: {
      foldersOnly?: boolean;
      matchers?: Matcher[];
      conditionState?: ConditionState;
    },
  ): boolean {
    if (options?.foldersOnly && !media.can_expand) {
      return false;
    }

    for (const matcher of options?.matchers ?? []) {
      switch (matcher.type) {
        case 'date':
        case 'startdate':
          if (!this._matchStartDate(matcher, media)) {
            return false;
          }
          break;

        case 'template':
          if (!this._matchTemplate(hass, matcher, media, options?.conditionState)) {
            return false;
          }
          break;

        case 'title':
          if (!this._matchTitle(matcher, media)) {
            return false;
          }
          break;

        case 'or':
          if (
            !matcher.matchers.some((subMatcher) =>
              this.match(hass, media, {
                foldersOnly: options?.foldersOnly,
                matchers: [subMatcher],
                conditionState: options?.conditionState,
              }),
            )
          ) {
            return false;
          }
          break;
      }
    }

    return true;
  }

  private _matchStartDate(
    matcher: DateMatcher | StartDateMatcher,
    media: RichBrowseMedia<BrowseMediaMetadata>,
  ): boolean {
    const startTime = media._metadata?.startTime;
    if (!startTime) {
      return false;
    }

    const earliestStart = sub(new Date(), {
      years: matcher.since.years ?? 0,
      months: matcher.since.months ?? 0,
      days: matcher.since.days ?? 0,
      hours: matcher.since.hours ?? 0,
      minutes: matcher.since.minutes ?? 0,
    });

    if (media.can_expand) {
      // A folder that starts before `earliestStart` may still hold media that
      // starts after earliestStart, so a folder matches by when it *ends* A
      // folder without an end time may hold media that starts at any later
      // time.
      const endTime = media._metadata?.endTime;
      return !endTime || endTime > earliestStart;
    }
    return startTime >= earliestStart;
  }

  private _matchTemplate(
    hass: HomeAssistant,
    matcher: TemplateMatcher,
    media: RichBrowseMedia<BrowseMediaMetadata>,
    conditionState?: ConditionState,
  ): boolean {
    return (
      this._templateRenderer.renderRecursively(hass, matcher.value_template, {
        conditionState,
        mediaData: getTemplateMediaData(media),
      }) === true
    );
  }

  private _matchTitle(
    matcher: TitleMatcher,
    media: RichBrowseMedia<BrowseMediaMetadata>,
  ): boolean {
    const valueToMatch = matcher.regexp
      ? regexpExtract(matcher.regexp, media.title, { groupName: REGEXP_GROUP_VALUE_KEY })
      : media.title;

    if (!valueToMatch) {
      return false;
    }

    if (matcher.title) {
      return valueToMatch === matcher.title;
    }

    return true;
  }
}
