import type { ConditionState } from '../../condition-trigger/conditions/types';
import {
  folderTypeSchema,
  type FolderConfig,
  type FolderType,
} from '../../config/schema/folders';
import type { HomeAssistant } from '../../ha/types';
import type { Limited } from '../../query-source';
import type { Endpoint } from '../../types';
import type { ViewFolder, ViewItem, ViewMedia } from '../../view/item';
import type { ViewItemCapabilities } from '../../view/types';
import type { TemplateRenderer } from '../templates';
import { sortItems } from '../view/sort';
import { HAFoldersEngine } from './ha/engine';
import type {
  DownloadHelpers,
  EngineOptions,
  FolderQuery,
  FoldersEngine,
} from './types';

export class FoldersExecutor {
  private _ha: FoldersEngine;

  constructor(templateRenderer: TemplateRenderer, engines?: { ha?: HAFoldersEngine }) {
    this._ha = engines?.ha ?? new HAFoldersEngine(templateRenderer);
  }

  public getDefaultQueryParameters(folder: FolderConfig): FolderQuery | null {
    return this._getFolderEngine(folder.type)?.getDefaultQueryParameters(folder) ?? null;
  }

  public async expandFolder(
    hass: HomeAssistant,
    query: Limited<FolderQuery>,
    conditionState?: ConditionState,
    engineOptions?: EngineOptions,
  ): Promise<ViewItem[] | null> {
    const results =
      (await this._getFolderEngine(query.folder.type)?.expandFolder(
        hass,
        query,
        conditionState,
        engineOptions,
      )) ?? null;
    return results ? sortItems(results) : null;
  }

  public getUpQuery(query: FolderQuery): FolderQuery | null {
    return this._getFolderEngine(query.folder.type)?.getUpQuery(query) ?? null;
  }

  public getDownQuery(item: ViewFolder): FolderQuery | null {
    return this._getFolderEngine(item.getFolder()?.type)?.getDownQuery(item) ?? null;
  }

  public getItemCapabilities(item: ViewItem): ViewItemCapabilities | null {
    return (
      this._getFolderEngine(item.getFolder()?.type)?.getItemCapabilities(item) ?? null
    );
  }

  public async getDownloadPath(
    hass: HomeAssistant | null,
    item: ViewItem,
    helpers?: DownloadHelpers,
  ): Promise<Endpoint | null> {
    return await (this._getFolderEngine(item.getFolder()?.type)?.getDownloadPath(
      hass,
      item,
      helpers,
    ) ?? null);
  }

  public async favorite(
    hass: HomeAssistant | null,
    item: ViewItem,
    favorite: boolean,
  ): Promise<void> {
    return await this._getFolderEngine(item.getFolder()?.type)?.favorite(
      hass,
      item,
      favorite,
    );
  }

  public getMediaSeekTime(media: ViewMedia, target: Date): number | null {
    return (
      this._getFolderEngine(media.getFolder()?.type)?.getMediaSeekTime(media, target) ??
      null
    );
  }

  public areResultsFresh(resultsTimestamp: Date, query: FolderQuery): boolean {
    return (
      this._getFolderEngine(query.folder.type)?.areResultsFresh(
        resultsTimestamp,
        query,
      ) ?? true
    );
  }

  private _getFolderEngine(type?: FolderType): FoldersEngine | null {
    switch (type) {
      case folderTypeSchema.enum.ha:
        return this._ha;
    }
    return null;
  }
}
