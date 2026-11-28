import { parseISO } from 'date-fns';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BrowseMediaCache,
  browseMediaSchema,
  type BrowseMedia,
  type RichBrowseMedia,
} from '../../../src/ha/browse-media/types';
import {
  BrowseMediaWalker,
  type BrowseMediaOpeningOrder,
  type BrowseMediaTargetConfig,
  type BrowseMediaWalkDirection,
} from '../../../src/ha/browse-media/walker';
import { homeAssistantWSRequest } from '../../../src/ha/ws-request';
import { isValidDate } from '../../../src/utils/date/validity';
import {
  createBrowseMedia,
  createBrowseMediaFolder,
  createHASS,
  flushPromises,
} from '../../test-utils';

vi.mock('../../../src/ha/ws-request');

interface TestMetadata {
  custom: string;
}

interface DatedMetadata {
  startTime?: Date;
}

// Serves browse media responses from `tree`, keyed by media content ID. Records
// each requested ID, and the most requests open at once.
const mockTree = (
  tree: Record<string, BrowseMedia>,
): { requested: string[]; maxInFlight: () => number } => {
  const requested: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;

  vi.mocked(homeAssistantWSRequest).mockImplementation(
    async (_hass, _schema, request) => {
      const id = request.media_content_id;
      requested.push(id);

      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);

      // Keeps this request open while its siblings start, so `maxInFlight` counts them.
      await flushPromises();

      inFlight--;

      if (!(id in tree)) {
        throw new Error(`Unexpected media_content_id in mock: ${id}`);
      }
      return tree[id];
    },
  );

  return { requested, maxInFlight: () => maxInFlight };
};

const createFolder = (id: string, children?: BrowseMedia[]): BrowseMedia =>
  createBrowseMediaFolder({
    media_content_id: id,
    title: id,
    children: children ?? null,
  });

const createFile = (id: string): BrowseMedia =>
  createBrowseMedia({ media_content_id: id, title: id });

const datedConfig: BrowseMediaTargetConfig<DatedMetadata> = {
  metadataGenerator: (media) => {
    const startTime = parseISO(media.title);
    return isValidDate(startTime) ? { startTime } : {};
  },
  next: (child) => (child.can_expand ? datedConfig : null),
};

const createOpeningOrder = (
  needed: number,
  direction: BrowseMediaWalkDirection = 'newest-first',
): BrowseMediaOpeningOrder<DatedMetadata> => ({
  direction,
  getStartTime: (folder) => folder._metadata?.startTime ?? null,
  canStopOpening: (results, isCountable) =>
    results.filter((media) => isCountable(media._metadata?.startTime ?? null)).length >=
    needed,
});

const getIDs = (media: RichBrowseMedia<unknown>[]): string[] =>
  media.map((item) => item.media_content_id);

describe('BrowseMediaWalker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return nothing without targets', async () => {
    expect(await new BrowseMediaWalker().walk(createHASS(), [], {})).toEqual([]);
    expect(homeAssistantWSRequest).not.toHaveBeenCalled();
  });

  it('should return the children of a target', async () => {
    const child = createBrowseMedia();
    const parent = createBrowseMedia({
      media_content_id: 'media/parent',
      children: [child],
    });

    vi.mocked(homeAssistantWSRequest).mockResolvedValue(parent);

    const hass = createHASS();
    const result = await new BrowseMediaWalker().walk(hass, ['media/parent'], {});

    expect(homeAssistantWSRequest).toHaveBeenCalledWith(hass, browseMediaSchema, {
      type: 'media_source/browse_media',
      media_content_id: 'media/parent',
    });
    expect(result).toEqual([child]);
  });

  it('should walk each target and combine their results', async () => {
    const { requested } = mockTree({
      a: createFolder('a', [createFile('a/file')]),
      b: createFolder('b', [createFile('b/file')]),
    });

    const results = await new BrowseMediaWalker().walk(createHASS(), ['a', 'b'], {});

    expect(getIDs(results)).toEqual(['a/file', 'b/file']);
    expect(requested).toHaveLength(2);
  });

  describe('should generate metadata', () => {
    it('should generate metadata for a child', async () => {
      vi.mocked(homeAssistantWSRequest).mockResolvedValue(
        createBrowseMedia({
          media_content_id: 'media/parent',
          children: [createBrowseMedia({ media_content_id: 'media/child' })],
        }),
      );

      const result = await new BrowseMediaWalker().walk<TestMetadata>(
        createHASS(),
        ['media/parent'],
        { metadataGenerator: () => ({ custom: 'foo' }) },
      );

      expect(result.length).toBe(1);
      expect(result[0]?._metadata).toEqual({ custom: 'foo' });
    });

    it('should return nothing for a target without children', async () => {
      vi.mocked(homeAssistantWSRequest).mockResolvedValue(
        createBrowseMedia({ media_content_id: 'media/parent', children: null }),
      );

      const result = await new BrowseMediaWalker().walk<TestMetadata>(
        createHASS(),
        ['media/parent'],
        { metadataGenerator: () => ({ custom: 'foo' }) },
      );

      expect(result).toEqual([]);
    });

    it('should leave metadata unset when the generator returns null', async () => {
      const child = createBrowseMedia({ media_content_id: 'media/child' });
      vi.mocked(homeAssistantWSRequest).mockResolvedValue(
        createBrowseMedia({ media_content_id: 'media/parent', children: [child] }),
      );

      const result = await new BrowseMediaWalker().walk<TestMetadata>(
        createHASS(),
        ['media/parent'],
        { metadataGenerator: () => null },
      );

      expect(result).toEqual([child]);
      expect(result[0]?._metadata).toBeUndefined();
    });

    it('should pass the opened folder to the generator as the parent', async () => {
      mockTree({
        'media/parent': createFolder('media/parent', [createFolder('media/sub')]),
        'media/sub': createFolder('media/sub', [createFile('media/file')]),
      });

      const config: BrowseMediaTargetConfig<TestMetadata> = {
        metadataGenerator: (media, parent) => ({
          custom: `${parent?.media_content_id ?? 'root'}>${media.media_content_id}`,
        }),
        next: (child) => (child.can_expand ? config : null),
      };

      const result = await new BrowseMediaWalker().walk(
        createHASS(),
        ['media/parent'],
        config,
      );

      expect(result.map((media) => media._metadata)).toEqual([
        { custom: 'media/sub>media/file' },
      ]);
    });
  });

  describe('should update metadata for children', () => {
    it('should call the children metadata updater with all children', async () => {
      vi.mocked(homeAssistantWSRequest).mockResolvedValue(
        createBrowseMedia({
          media_content_id: 'media/parent',
          children: [
            createBrowseMedia({ media_content_id: 'media/child-1' }),
            createBrowseMedia({ media_content_id: 'media/child-2' }),
          ],
        }),
      );

      const cache = new BrowseMediaCache<TestMetadata>();
      const result = await new BrowseMediaWalker().walk<TestMetadata>(
        createHASS(),
        ['media/parent'],
        {
          metadataGenerator: () => ({ custom: 'foo' }),
          childrenMetadataUpdater: (children) => {
            for (const child of children) {
              child._metadata = {
                custom: `${child._metadata?.custom}-${child.media_content_id}`,
              };
            }
          },
        },
        { cache },
      );

      expect(result.map((media) => media._metadata)).toEqual([
        { custom: 'foo-media/child-1' },
        { custom: 'foo-media/child-2' },
      ]);

      // The cache holds only what Home Assistant returned.
      expect(cache.get('media/parent')?.children?.[0]?._metadata).toBeUndefined();
    });

    it('should call the children metadata updater without children', async () => {
      vi.mocked(homeAssistantWSRequest).mockResolvedValue(
        createBrowseMedia({ media_content_id: 'media/parent', children: null }),
      );

      const childrenMetadataUpdater = vi.fn();
      await new BrowseMediaWalker().walk(createHASS(), ['media/parent'], {
        childrenMetadataUpdater,
      });

      expect(childrenMetadataUpdater).toHaveBeenCalledWith([]);
    });
  });

  it('should omit children that fail the matcher', async () => {
    const childToKeep = createBrowseMedia({ media_content_id: 'media/child-keep' });
    const childToFilter = createBrowseMedia({ media_content_id: 'media/child-filter' });
    vi.mocked(homeAssistantWSRequest).mockResolvedValue(
      createBrowseMedia({
        media_content_id: 'media/parent',
        children: [childToKeep, childToFilter],
      }),
    );

    const result = await new BrowseMediaWalker().walk(createHASS(), ['media/parent'], {
      matcher: (media) => media.media_content_id === 'media/child-keep',
    });

    expect(result).toEqual([childToKeep]);
  });

  it("should generate and update every child's metadata before matching", async () => {
    mockTree({
      parent: createFolder('parent', [createFile('kept'), createFile('dropped')]),
    });

    let updatedIDs: string[] = [];
    const result = await new BrowseMediaWalker().walk<TestMetadata>(
      createHASS(),
      ['parent'],
      {
        metadataGenerator: (media) => ({ custom: media.title }),
        childrenMetadataUpdater: (children) => {
          updatedIDs = getIDs(children);
        },
        matcher: (media) => media._metadata?.custom === 'kept',
      },
    );

    expect(getIDs(result)).toEqual(['kept']);
    expect(updatedIDs).toEqual(['kept', 'dropped']);
  });

  it("should apply the children filter to each folder's children separately", async () => {
    const createParent = (id: string): BrowseMedia =>
      createBrowseMedia({
        media_content_id: id,
        children: ['1', '2', 'unmatched'].map((child) =>
          createBrowseMedia({ media_content_id: `${id}/${child}` }),
        ),
      });
    mockTree({ a: createParent('a'), b: createParent('b') });

    const result = await new BrowseMediaWalker().walk(createHASS(), ['a', 'b'], {
      matcher: (media) => !media.media_content_id.endsWith('unmatched'),
      childrenFilter: (children) => children.slice(-1),
    });

    expect(getIDs(result)).toEqual(['a/2', 'b/2']);
  });

  it('should open the folders for which next() gives a config and return the rest', async () => {
    const { requested } = mockTree({
      root: createFolder('root', [
        createFile('file-1'),
        createFolder('opened'),
        createFolder('returned'),
      ]),
      opened: createFolder('opened', [createFile('file-2')]),
    });

    const fileConfig: BrowseMediaTargetConfig = {};
    const result = await new BrowseMediaWalker().walk(createHASS(), ['root'], {
      next: (child) => (child.media_content_id === 'opened' ? fileConfig : null),
    });

    expect(getIDs(result)).toEqual(['file-1', 'file-2', 'returned']);
    expect(requested).toEqual(['root', 'opened']);
  });

  it('should open each folder with the config that next() returns for it', async () => {
    mockTree({
      root: createFolder('root', [createFolder('folder')]),
      folder: createFolder('folder', [createFile('kept'), createFile('dropped')]),
    });

    const folderConfig: BrowseMediaTargetConfig = {
      matcher: (media) => media.media_content_id === 'kept',
    };
    const result = await new BrowseMediaWalker().walk(createHASS(), ['root'], {
      next: (child) => (child.can_expand ? folderConfig : null),
    });

    expect(getIDs(result)).toEqual(['kept']);
  });

  it('should return results in listing order regardless of which request finishes first', async () => {
    vi.mocked(homeAssistantWSRequest).mockImplementation(
      async (_hass, _schema, request) => {
        const id = request.media_content_id;
        if (id === 'root') {
          return createFolder('root', [createFolder('slow'), createFolder('fast')]);
        }
        await new Promise((resolve) => setTimeout(resolve, id === 'slow' ? 20 : 0));
        return createFolder(id, [createFile(`${id}/file`)]);
      },
    );

    const config: BrowseMediaTargetConfig = {
      next: (child) => (child.can_expand ? config : null),
    };
    const result = await new BrowseMediaWalker().walk(createHASS(), ['root'], config);

    expect(getIDs(result)).toEqual(['slow/file', 'fast/file']);
  });

  it('should open every folder in parallel without an opening order', async () => {
    const { requested, maxInFlight } = mockTree({
      root: createFolder('root', [
        createFolder('2026-11-26'),
        createFolder('2026-11-27'),
      ]),
      '2026-11-26': createFolder('2026-11-26', [createFile('2026-11-26T10:00:00')]),
      '2026-11-27': createFolder('2026-11-27', [createFile('2026-11-27T10:00:00')]),
    });

    const result = await new BrowseMediaWalker().walk(
      createHASS(),
      ['root'],
      datedConfig,
    );

    expect(getIDs(result)).toEqual(['2026-11-26T10:00:00', '2026-11-27T10:00:00']);
    expect(requested).toHaveLength(3);
    expect(maxInFlight()).toBe(2);
  });

  describe('should use the cache', () => {
    it('should read a cached response', async () => {
      const child = createBrowseMedia({ media_content_id: 'media/child' });
      const parent = createBrowseMedia({
        media_content_id: 'media/parent',
        children: [child],
      });
      vi.mocked(homeAssistantWSRequest).mockResolvedValue(parent);

      const cache = new BrowseMediaCache();
      const hass = createHASS();
      const walker = new BrowseMediaWalker();

      expect(await walker.walk(hass, ['media/parent'], {}, { cache })).toEqual([child]);
      expect(cache.get('media/parent')).toEqual(parent);

      expect(await walker.walk(hass, ['media/parent'], {}, { cache })).toEqual([child]);
      expect(homeAssistantWSRequest).toHaveBeenCalledTimes(1);
    });

    it('should write to the cache without reading it when allowCached is false', async () => {
      const fresh = createBrowseMedia({
        media_content_id: 'media/parent',
        title: 'Fresh',
      });
      vi.mocked(homeAssistantWSRequest).mockResolvedValueOnce(fresh);

      const cache = new BrowseMediaCache();
      cache.set(
        'media/parent',
        createBrowseMedia({ media_content_id: 'media/parent', title: 'Stale' }),
      );

      await new BrowseMediaWalker().walk(
        createHASS(),
        ['media/parent'],
        {},
        { cache, allowCached: false },
      );

      expect(homeAssistantWSRequest).toHaveBeenCalledTimes(1);
      expect(cache.get('media/parent')).toEqual(fresh);
    });

    it('should generate metadata for a walk that hits the cache', async () => {
      vi.mocked(homeAssistantWSRequest).mockResolvedValue(
        createBrowseMedia({
          media_content_id: 'media/parent',
          children: [createBrowseMedia({ media_content_id: 'media/child' })],
        }),
      );

      const cache = new BrowseMediaCache<TestMetadata>();
      const walker = new BrowseMediaWalker();

      const first = await walker.walk(
        createHASS(),
        ['media/parent'],
        { metadataGenerator: () => ({ custom: 'first' }) },
        { cache },
      );
      const second = await walker.walk(
        createHASS(),
        ['media/parent'],
        { metadataGenerator: () => ({ custom: 'second' }) },
        { cache },
      );

      expect(homeAssistantWSRequest).toHaveBeenCalledTimes(1);
      expect(first[0]?._metadata).toEqual({ custom: 'first' });
      expect(second[0]?._metadata).toEqual({ custom: 'second' });
    });
  });

  describe('should walk in an opening order', () => {
    const createDays = (filesPerDay: number): Record<string, BrowseMedia> => {
      const days = ['2026-11-25', '2026-11-26', '2026-11-27'];
      return {
        root: createFolder(
          'root',
          days.map((day) => createFolder(day)),
        ),
        ...Object.fromEntries(
          days.map((day) => [
            day,
            createFolder(
              day,
              Array.from({ length: filesPerDay }, (_, index) =>
                createFile(`${day}T1${index}:00:00`),
              ),
            ),
          ]),
        ),
      };
    };

    it('should open folders newest first and stop once it has enough results', async () => {
      const { requested, maxInFlight } = mockTree(createDays(2));

      const result = await new BrowseMediaWalker().walk(
        createHASS(),
        ['root'],
        datedConfig,
        { openingOrder: createOpeningOrder(3) },
      );

      expect(requested).toEqual(['root', '2026-11-27', '2026-11-26']);
      expect(maxInFlight()).toBe(1);
      expect(getIDs(result)).toEqual([
        '2026-11-26T10:00:00',
        '2026-11-26T11:00:00',
        '2026-11-27T10:00:00',
        '2026-11-27T11:00:00',
      ]);
    });

    it('should open folders oldest first and stop once it has enough results', async () => {
      const { requested } = mockTree(createDays(2));

      const result = await new BrowseMediaWalker().walk(
        createHASS(),
        ['root'],
        datedConfig,
        { openingOrder: createOpeningOrder(3, 'oldest-first') },
      );

      expect(requested).toEqual(['root', '2026-11-25', '2026-11-26']);
      expect(getIDs(result)).toEqual([
        '2026-11-25T10:00:00',
        '2026-11-25T11:00:00',
        '2026-11-26T10:00:00',
        '2026-11-26T11:00:00',
      ]);
    });

    it('should open every folder when it never has enough results', async () => {
      const { requested } = mockTree(createDays(2));

      const result = await new BrowseMediaWalker().walk(
        createHASS(),
        ['root'],
        datedConfig,
        { openingOrder: createOpeningOrder(100) },
      );

      expect(requested).toHaveLength(4);
      expect(result).toHaveLength(6);
    });

    it('should open folders that share a start time together before deciding whether to stop', async () => {
      // Camera A alone has the 3 results needed, but camera B holds the newest.
      const { requested, maxInFlight } = mockTree({
        root: createFolder('root', [
          createFolder('2026-11-26'),
          { ...createFolder('camera-a'), title: '2026-11-27' },
          { ...createFolder('camera-b'), title: '2026-11-27' },
        ]),
        '2026-11-26': createFolder('2026-11-26', [createFile('2026-11-26T10:00:00')]),
        'camera-a': createFolder('camera-a', [
          createFile('2026-11-27T10:00:00'),
          createFile('2026-11-27T11:00:00'),
          createFile('2026-11-27T12:00:00'),
        ]),
        'camera-b': createFolder('camera-b', [createFile('2026-11-27T23:00:00')]),
      });

      const result = await new BrowseMediaWalker().walk(
        createHASS(),
        ['root'],
        datedConfig,
        { openingOrder: createOpeningOrder(3) },
      );

      expect(requested).toEqual(['root', 'camera-a', 'camera-b']);
      expect(maxInFlight()).toBe(2);
      expect(getIDs(result)).toEqual([
        '2026-11-27T10:00:00',
        '2026-11-27T11:00:00',
        '2026-11-27T12:00:00',
        '2026-11-27T23:00:00',
      ]);
    });

    it('should open undated folders first, without counting their older results', async () => {
      const { requested } = mockTree({
        root: createFolder('root', [
          createFolder('2026-11-26'),
          createFolder('2026-11-27'),
          createFolder('exports'),
        ]),
        exports: createFolder(
          'exports',
          Array.from({ length: 5 }, (_, index) =>
            createFile(`2026-10-0${index + 1}T10:00:00`),
          ),
        ),
        '2026-11-26': createFolder('2026-11-26', [createFile('2026-11-26T10:00:00')]),
        '2026-11-27': createFolder('2026-11-27', [createFile('2026-11-27T10:00:00')]),
      });

      const result = await new BrowseMediaWalker().walk(
        createHASS(),
        ['root'],
        datedConfig,
        { openingOrder: createOpeningOrder(2) },
      );

      expect(requested).toEqual(['root', 'exports', '2026-11-27', '2026-11-26']);
      expect(getIDs(result)).toEqual([
        '2026-11-26T10:00:00',
        '2026-11-27T10:00:00',
        '2026-10-01T10:00:00',
        '2026-10-02T10:00:00',
        '2026-10-03T10:00:00',
        '2026-10-04T10:00:00',
        '2026-10-05T10:00:00',
      ]);
    });

    it('should count the newer results of undated folders', async () => {
      const { requested } = mockTree({
        root: createFolder('root', [
          createFolder('2026-11-26'),
          createFolder('2026-11-27'),
          createFolder('exports'),
        ]),
        exports: createFolder('exports', [createFile('2026-11-27T23:00:00')]),
        '2026-11-26': createFolder('2026-11-26', [createFile('2026-11-26T10:00:00')]),
        '2026-11-27': createFolder('2026-11-27', [createFile('2026-11-27T10:00:00')]),
      });

      const result = await new BrowseMediaWalker().walk(
        createHASS(),
        ['root'],
        datedConfig,
        { openingOrder: createOpeningOrder(2) },
      );

      expect(requested).toEqual(['root', 'exports', '2026-11-27']);
      expect(getIDs(result)).toEqual(['2026-11-27T10:00:00', '2026-11-27T23:00:00']);
    });

    it('should open the newest dated folder even when undated folders hold enough newer results', async () => {
      // The two files in `exports` would be the 2 results needed, but the walker
      // still opens 2026-11-27. A dated folder holds media up to the next
      // folder's start time, and no folder comes after 2026-11-27, so its media
      // could be newer than anything in `exports`.
      const { requested } = mockTree({
        root: createFolder('root', [
          createFolder('2026-11-26'),
          createFolder('2026-11-27'),
          createFolder('exports'),
        ]),
        exports: createFolder('exports', [
          createFile('2026-11-28T10:00:00'),
          createFile('2026-11-28T11:00:00'),
        ]),
        '2026-11-26': createFolder('2026-11-26', [createFile('2026-11-26T10:00:00')]),
        '2026-11-27': createFolder('2026-11-27', [createFile('2026-11-27T10:00:00')]),
      });

      const result = await new BrowseMediaWalker().walk(
        createHASS(),
        ['root'],
        datedConfig,
        { openingOrder: createOpeningOrder(2) },
      );

      expect(requested).toEqual(['root', 'exports', '2026-11-27']);
      expect(getIDs(result)).toEqual([
        '2026-11-27T10:00:00',
        '2026-11-28T10:00:00',
        '2026-11-28T11:00:00',
      ]);
    });

    it('should count the older results of undated folders when walking oldest first', async () => {
      const { requested } = mockTree({
        root: createFolder('root', [
          createFolder('2026-11-26'),
          createFolder('2026-11-27'),
          createFolder('exports'),
        ]),
        exports: createFolder('exports', [
          createFile('2026-10-01T10:00:00'),
          createFile('2026-10-02T10:00:00'),
        ]),
        '2026-11-26': createFolder('2026-11-26', [createFile('2026-11-26T10:00:00')]),
        '2026-11-27': createFolder('2026-11-27', [createFile('2026-11-27T10:00:00')]),
      });

      const result = await new BrowseMediaWalker().walk(
        createHASS(),
        ['root'],
        datedConfig,
        { openingOrder: createOpeningOrder(2, 'oldest-first') },
      );

      expect(requested).toEqual(['root', 'exports']);
      expect(getIDs(result)).toEqual(['2026-10-01T10:00:00', '2026-10-02T10:00:00']);
    });

    it('should not count the newer results of undated folders when walking oldest first', async () => {
      const { requested } = mockTree({
        root: createFolder('root', [
          createFolder('2026-11-26'),
          createFolder('2026-11-27'),
          createFolder('exports'),
        ]),
        exports: createFolder('exports', [
          createFile('2026-12-01T10:00:00'),
          createFile('2026-12-02T10:00:00'),
        ]),
        '2026-11-26': createFolder('2026-11-26', [createFile('2026-11-26T10:00:00')]),
        '2026-11-27': createFolder('2026-11-27', [createFile('2026-11-27T10:00:00')]),
      });

      const result = await new BrowseMediaWalker().walk(
        createHASS(),
        ['root'],
        datedConfig,
        { openingOrder: createOpeningOrder(2, 'oldest-first') },
      );

      expect(requested).toEqual(['root', 'exports', '2026-11-26', '2026-11-27']);
      expect(getIDs(result)).toEqual([
        '2026-11-26T10:00:00',
        '2026-11-27T10:00:00',
        '2026-12-01T10:00:00',
        '2026-12-02T10:00:00',
      ]);
    });

    it('should open an older folder that may hold newer media than the files beside it', async () => {
      const { requested } = mockTree({
        root: createFolder('root', [
          createFile('2026-11-26T12:00:00'),
          createFolder('2026-11-26'),
          createFolder('2026-11-27'),
        ]),
        '2026-11-26': createFolder('2026-11-26', [createFile('2026-11-26T20:00:00')]),
        '2026-11-27': createFolder('2026-11-27', [createFile('2026-11-27T10:00:00')]),
      });

      const result = await new BrowseMediaWalker().walk(
        createHASS(),
        ['root'],
        datedConfig,
        { openingOrder: createOpeningOrder(2) },
      );

      expect(requested).toEqual(['root', '2026-11-27', '2026-11-26']);
      expect(getIDs(result)).toEqual([
        '2026-11-26T12:00:00',
        '2026-11-26T20:00:00',
        '2026-11-27T10:00:00',
      ]);
    });

    it.each<[BrowseMediaWalkDirection, string, string, string[]]>([
      [
        'newest-first',
        '2026-11-27',
        '2026-11-26',
        ['2026-11-26T10:00:00', 'undated-1', 'undated-2'],
      ],
      [
        'oldest-first',
        '2026-11-26',
        '2026-11-27',
        ['undated-1', 'undated-2', '2026-11-27T10:00:00'],
      ],
    ])(
      'should never count results without a start time when walking %s',
      async (direction, first, second, expectedIDs) => {
        const { requested } = mockTree({
          root: createFolder('root', [
            createFolder('2026-11-26'),
            createFolder('2026-11-27'),
          ]),
          [first]: createFolder(first, [
            createFile('undated-1'),
            createFile('undated-2'),
          ]),
          [second]: createFolder(second, [createFile(`${second}T10:00:00`)]),
        });

        const result = await new BrowseMediaWalker().walk(
          createHASS(),
          ['root'],
          datedConfig,
          { openingOrder: createOpeningOrder(1, direction) },
        );

        expect(requested).toEqual(['root', first, second]);
        expect(getIDs(result)).toEqual(expectedIDs);
      },
    );

    it('should count results from folders opened earlier when deciding whether to stop', async () => {
      const { requested } = mockTree({
        root: createFolder('root', [
          createFolder('2025-01-01'),
          createFolder('2026-01-01'),
        ]),
        '2026-01-01': createFolder('2026-01-01', [createFile('2026-06-01T10:00:00')]),
        '2025-01-01': createFolder('2025-01-01', [
          createFolder('2025-11-01'),
          createFolder('2025-12-01'),
        ]),
        '2025-12-01': createFolder('2025-12-01', [createFile('2025-12-01T10:00:00')]),
        '2025-11-01': createFolder('2025-11-01', [createFile('2025-11-01T10:00:00')]),
      });

      const result = await new BrowseMediaWalker().walk(
        createHASS(),
        ['root'],
        datedConfig,
        { openingOrder: createOpeningOrder(2) },
      );

      // The 2026 result and the December result let the 2025 folder stop, so
      // it never opens November.
      expect(requested).toEqual(['root', '2026-01-01', '2025-01-01', '2025-12-01']);
      expect(getIDs(result)).toEqual(['2025-12-01T10:00:00', '2026-06-01T10:00:00']);
    });

    it('should stop a folder opening its remaining folders without stopping its siblings', async () => {
      const { requested } = mockTree({
        root: createFolder('root', [
          { ...createFolder('camera-a'), title: '2026-11-27' },
          { ...createFolder('camera-b'), title: '2026-11-27' },
        ]),
        'camera-a': createFolder('camera-a', [
          createFolder('2026-11-27T22:00:00'),
          createFolder('2026-11-27T23:00:00'),
        ]),
        '2026-11-27T23:00:00': createFolder('2026-11-27T23:00:00', [
          createFile('2026-11-27T23:10:00'),
          createFile('2026-11-27T23:20:00'),
        ]),
        'camera-b': createFolder('camera-b', [
          createFile('2026-11-27T01:00:00'),
          createFile('2026-11-27T02:00:00'),
        ]),
      });

      const result = await new BrowseMediaWalker().walk(
        createHASS(),
        ['root'],
        datedConfig,
        { openingOrder: createOpeningOrder(2) },
      );

      // Camera A stops after its 23:00 folder, while the walker still
      // returns both of camera B's files.
      expect(requested).not.toContain('2026-11-27T22:00:00');
      expect(getIDs(result)).toEqual([
        '2026-11-27T23:10:00',
        '2026-11-27T23:20:00',
        '2026-11-27T01:00:00',
        '2026-11-27T02:00:00',
      ]);
    });
  });
});
