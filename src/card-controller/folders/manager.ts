import { cloneDeep } from 'lodash-es';

import type { ConditionState } from '../../condition-trigger/conditions/types';
import type { FolderConfig, FolderConfigWithoutID } from '../../config/schema/folders';
import { localize } from '../../localize/localize';
import {
  catchRequestFailure,
  hasUnsupportedFilters,
  QuerySource,
  type Limited,
  type QueryOutcome,
} from '../../query-source.js';
import type { Endpoint } from '../../types';
import { getFolderID } from '../../utils/folder';
import type { ViewFolder, ViewItem, ViewMedia } from '../../view/item';
import type { ViewItemCapabilities } from '../../view/types';
import type { CardFoldersAPI } from '../types';
import { FoldersExecutor } from './executor';
import {
  FolderInitializationError,
  type EngineOptions,
  type FolderQuery,
} from './types';

export class FoldersManager {
  private _api: CardFoldersAPI;
  private _executor: FoldersExecutor;
  private _folders: Map<string, FolderConfig> = new Map();

  constructor(api: CardFoldersAPI, executor?: FoldersExecutor) {
    this._api = api;
    this._executor = executor ?? new FoldersExecutor(this._api.getTemplateManager());
  }

  public deleteFolders(): void {
    this._folders.clear();
  }

  public addFolders(folders: FolderConfigWithoutID[]): void {
    for (const folder of folders) {
      const folderNumber = this._folders.size;
      const id = getFolderID(folder, folderNumber);
      if (this._folders.has(id)) {
        throw new FolderInitializationError(
          localize('error.duplicate_folder_id'),
          folder,
        );
      }

      this._folders.set(id, {
        title: `${localize('common.folder')} ${folderNumber}`,
        ...cloneDeep(folder),
        id,
      });
    }
  }

  public hasFolders(): boolean {
    return this._folders.size > 0;
  }
  public getFolderCount(): number {
    return this._folders.size;
  }
  public getFolders(): MapIterator<[string, FolderConfig]> {
    return this._folders.entries();
  }
  public getFolder(id?: string): FolderConfig | null {
    return id
      ? this._folders.get(id) ?? null
      : this._folders.values().next().value ?? null;
  }

  public getDefaultQueryParameters(folder?: FolderConfig): FolderQuery | null {
    const _folder = folder ?? this.getFolder();
    return _folder ? this._executor.getDefaultQueryParameters(_folder) : null;
  }

  public async expandFolder(
    query: Limited<FolderQuery>,
    conditionState?: ConditionState,
    engineOptions?: EngineOptions,
  ): Promise<QueryOutcome<ViewItem[]>> {
    const items: ViewItem[] = [];
    const hass = this._api.getHASSManager().getHASS();
    if (hasUnsupportedFilters(query) || !hass) {
      return { results: items, failures: [] };
    }

    const failure = await catchRequestFailure(
      QuerySource.Folder,
      new Set([query.folder.id]),
      async () => {
        items.push(
          ...((await this._executor.expandFolder(
            hass,
            query,
            conditionState,
            engineOptions,
          )) ?? []),
        );
      },
    );
    return { results: items, failures: failure ? [failure] : [] };
  }

  public areResultsFresh(resultsTimestamp: Date, query: FolderQuery): boolean {
    return this._executor.areResultsFresh(resultsTimestamp, query);
  }

  public getUpQuery(query: FolderQuery): FolderQuery | null {
    return this._executor.getUpQuery(query);
  }

  public getDownQuery(item: ViewFolder): FolderQuery | null {
    return this._executor.getDownQuery(item);
  }

  public getItemCapabilities(item: ViewItem): ViewItemCapabilities | null {
    return this._executor.getItemCapabilities(item);
  }

  public async getDownloadPath(item: ViewItem): Promise<Endpoint | null> {
    return await this._executor.getDownloadPath(
      this._api.getHASSManager().getHASS(),
      item,
    );
  }

  public async favorite(item: ViewItem, favorite: boolean): Promise<void> {
    return await this._executor.favorite(
      this._api.getHASSManager().getHASS(),
      item,
      favorite,
    );
  }

  public getMediaSeekTime(media: ViewMedia, target: Date): number | null {
    return this._executor.getMediaSeekTime(media, target);
  }
}
