import { isEqual, uniq, uniqWith } from 'lodash-es';

import { getErrorText } from '../../../components-lib/notification/factory.js';
import type {
  Notification,
  NotificationContextItem,
  NotificationDetail,
} from '../../../config/schema/actions/types.js';
import { localize } from '../../../localize/localize.js';
import { QuerySource, type QueryFailure } from '../../../query-source.js';
import { getContextFromError } from '../../../utils/error-context.js';
import type { CardIssueManagerAPI } from '../../types.js';
import type { ResultSelection } from '../../view/types.js';
import { createRetryControl } from '../retry-control.js';
import type { Issue, IssueDescription } from '../types.js';

interface MediaQueryIssueContext {
  // The requests whose media is missing from the view.
  failures: QueryFailure[];

  // The result a retry selects when the view has no selected result.
  selectResult?: ResultSelection;
}

const FAILURE_ICONS: Record<QuerySource, string> = {
  [QuerySource.Camera]: 'mdi:cctv-off',
  [QuerySource.Folder]: 'mdi:folder-alert',
};

declare module 'issue' {
  interface IssueTriggerContext {
    media_query: MediaQueryIssueContext;
  }
}

export class MediaQueryIssue implements Issue {
  public readonly key = 'media_query' as const;

  private _api: CardIssueManagerAPI;

  // True while a retry query is in flight. The failures are retained throughout
  // (so the issue stays visible), but no further retry is scheduled until this
  // attempt resolves via a success (reset) or a fresh failure (trigger).
  private _retrying = false;

  private _failures: QueryFailure[] = [];
  private _selectResult: ResultSelection | null = null;

  constructor(api: CardIssueManagerAPI) {
    this._api = api;
  }

  // A fresh outcome (success or failure) ends any in-flight retry.
  public trigger(context: MediaQueryIssueContext): void {
    this._retrying = false;
    this._failures = context.failures;
    this._selectResult = context.selectResult ?? null;
  }

  public reset(): void {
    this._retrying = false;
    this._failures = [];
  }

  public hasIssue(): boolean {
    return !!this._failures.length;
  }

  public getIssue(): IssueDescription | null {
    return this.hasIssue() ? this._buildDescription() : null;
  }

  // There is still a failed query to retry as long as there are failures --
  // including while a retry is in flight -- so the backoff keeps escalating
  // across attempts instead of restarting each time one is dispatched.
  public needsRetry(): boolean {
    return this.hasIssue();
  }

  // A retry can be dispatched only when one is not already in flight; otherwise
  // the manager waits for the in-flight attempt to succeed or fail.
  public canRetryNow(): boolean {
    return this.hasIssue() && !this._retrying;
  }

  public retry(): boolean {
    if (!this.hasIssue()) {
      return false;
    }

    // An attempt is already running (only a forced retry reaches here while in
    // flight; scheduled ones are gated by canRetryNow). Do not dispatch a second
    // concurrent query -- the retry the caller wants is already happening.
    if (this._retrying) {
      return true;
    }

    // Mark the attempt in flight and keep the failures: they are cleared only
    // on confirmed success, or replaced on the next failure. The view manager
    // does not clear them up front for a retry (see setViewWithRetriedQuery).
    // The issue must stay visible until it is resolved, without any
    // "flicker"/resetting.
    this._retrying = true;
    this._runRetryQuery().catch(() => {});

    // Exclusive retry. No other issue should attempt to retry until the next
    // evaluation cycle, when we'll know if this was successful.
    return true;
  }

  private async _runRetryQuery(): Promise<void> {
    try {
      await this._api
        .getViewManager()
        .setViewWithRetriedQuery(this._selectResult ?? undefined);
    } finally {
      // The attempt has settled. On the normal paths a success (reset) or a
      // failure (trigger) has already cleared this flag; the query is not
      // guaranteed to report either, so clear it here as a fallback.
      this._retrying = false;
    }
  }

  public getNotification(): Notification | null {
    return this.getIssue()?.notification ?? null;
  }

  private _getFailureMetadata(): NotificationDetail[] {
    const details = this._failures.flatMap((failure) => {
      const error = failure.error == null ? null : getErrorText(failure.error);
      return Array.from(failure.ids, (id) => {
        const name = this._getName(failure.source, id);
        return {
          icon: FAILURE_ICONS[failure.source],
          text: error === null ? name : `${name}: ${error}`,
        };
      });
    });
    return uniqWith(details, isEqual);
  }

  private _getName(source: QuerySource, id: string): string {
    const title =
      source === QuerySource.Camera
        ? this._api.getCameraManager().getCameraMetadata(id)?.title
        : this._api.getFoldersManager().getFolder(id)?.title;
    return title ?? id;
  }

  private _buildDescription(): IssueDescription {
    const context = uniq(this._failures.map((failure) => failure.error)).flatMap(
      (error): NotificationContextItem[] => {
        const errorContext = getContextFromError(error);
        return errorContext ? [errorContext] : [];
      },
    );
    return {
      icon: 'mdi:alert',
      severity: 'high',
      notification: {
        heading: {
          icon: 'mdi:alert',
          severity: 'high',
          text: localize('issues.media_query.heading'),
        },
        metadata: this._getFailureMetadata(),
        ...(context.length && { context }),
        controls: [createRetryControl(this.key)],
      },
    };
  }
}
