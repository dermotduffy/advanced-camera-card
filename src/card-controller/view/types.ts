import type { ViewContext } from 'view';

import type { AdvancedCameraCardUserSpecifiedView } from '../../config/schema/common/const.js';
import { AdvancedCameraCardError } from '../../types.js';
import type { ViewItem } from '../../view/item.js';
import type { QueryResults } from '../../view/query-results.js';
import type { QueryExtendDirection } from '../../view/types.js';
import type { View, ViewParameters } from '../../view/view.js';

export interface ViewModifier {
  modify(view: View): boolean;
}

export interface QueryExecutorOptions {
  // Select the result of a query, based on time, an id match or an arbitrary
  // function. If no parameter is specified, the latest media will be selected
  // by default.
  selectResult?: {
    time?: {
      time: Date;
      favorCameraID?: string;
    };
    id?: string;
    func?: (media: ViewItem) => boolean;
  };
  rejectResults?: (results: QueryResults) => boolean;
  allowCached?: boolean;
}

export type ViewParametersUserSpecified = Partial<Omit<ViewParameters, 'view'>> & {
  view?: AdvancedCameraCardUserSpecifiedView;
};

export interface ViewFactoryOptions {
  // An existing view to evolve from.
  baseView?: View | null;

  // View parameters to set/evolve.
  params?: ViewParametersUserSpecified;

  // Modifiers to the view once created.
  modifiers?: ViewModifier[];

  // When failSafe is true the view will be changed to the default view, or the
  // `live` view if the configured default view is not supported.
  failSafe?: boolean;

  // When force is true the view change bypasses internal gates such as the
  // navigation lock. Reserved for internal callers that must override
  // user-facing locks (e.g. an active call ending).
  force?: boolean;

  // Options for the query executor that control how a query is executed and the
  // result selected.
  queryExecutorOptions?: QueryExecutorOptions;
}

export interface NewQueryViewFactoryOptions extends ViewFactoryOptions {
  // The folder a folder view shows (default: the first folder).
  folder?: string;
}

// The kind of query to run again after a failure.
export type QueryRetry =
  // Run the query the view already has again, with the same options.
  | { type: 'existing'; queryExecutorOptions?: QueryExecutorOptions }

  // Fetch the next media beyond the results shown, in the same direction.
  | { type: 'extend'; direction: QueryExtendDirection }

  // Rebuild the view's default query for the cameras that are ready now.
  | { type: 'new' };

export interface ViewManagerEpoch {
  manager: ViewManagerInterface;

  oldView?: View;
}

export interface ViewManagerInterface {
  getEpoch(): ViewManagerEpoch;

  getView(): View | null;
  hasView(): boolean;
  reset(): void;

  getQueryChunkSize(): number;

  canSetViewDefault(): boolean;
  setViewDefault(options?: ViewFactoryOptions): void;
  setViewByParameters(options?: ViewFactoryOptions): void;

  setViewDefaultWithNewQuery(options?: NewQueryViewFactoryOptions): Promise<void>;
  setViewByParametersWithNewQuery(options?: NewQueryViewFactoryOptions): Promise<void>;
  setViewByParametersWithExistingQuery(options?: ViewFactoryOptions): Promise<void>;

  setViewWithExtendedQuery(direction: QueryExtendDirection): Promise<void>;

  setViewWithRetriedQuery(retry: QueryRetry): Promise<void>;

  setViewWithMergedContext(context: ViewContext | null): void;
  setViewWithModifiers(modifiers: ViewModifier[]): void;

  hasMajorMediaChange(oldView?: View | null, newView?: View | null): boolean;
}

// No camera can serve the view.
export class ViewIncompatible extends AdvancedCameraCardError {
  constructor(context?: unknown) {
    super('', context);
  }
}

// No camera can serve the view *yet* (but an initializing camera may in
// future).
export class ViewDeferred extends AdvancedCameraCardError {
  constructor(context?: unknown) {
    super('', context);
  }
}
