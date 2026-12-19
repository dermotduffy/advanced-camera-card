import { describe, expect, it } from 'vitest';

import { AddChunkViewModifier } from '../../../../src/card-controller/view/modifiers/add-chunk';
import { QueryResults } from '../../../../src/view/query-results';
import { createLastSpan, UnifiedQuery } from '../../../../src/view/unified-query';
import {
  createEventQuery,
  createQueryFailure,
  createQueryOutcome,
  createView,
  TestViewMedia,
} from '../../../view/test-utils';

const createMedia = (id: string, startTime: string): TestViewMedia =>
  new TestViewMedia({ id, cameraID: 'camera', startTime: new Date(startTime) });

const older = createMedia('older', '2026-12-08T09:00:00');
const shown = createMedia('shown', '2026-12-08T10:00:00');
const newer = createMedia('newer', '2026-12-08T11:00:00');

const createQuery = (): UnifiedQuery =>
  new UnifiedQuery({ nodes: [createEventQuery('camera')], span: createLastSpan(50) });

describe('AddChunkViewModifier', () => {
  it('should add the chunk to the query and results of the view', () => {
    const view = createView({
      query: createQuery(),
      queryResults: new QueryResults({ results: [shown] }),
    });

    expect(
      new AddChunkViewModifier(createQueryOutcome([older]), 20, 'before').modify(view),
    ).toBe(true);

    expect(view.query?.getSpan()).toEqual(createLastSpan(70));
    expect(view.queryResults?.getResults()).toEqual([older, shown]);
  });

  it('should add the failures of the chunk to those of the results', () => {
    const missing = createQueryFailure('camera-2');
    const missingFromChunk = createQueryFailure('camera-3');
    const view = createView({
      query: createQuery(),
      queryResults: new QueryResults({ results: [shown], failures: [missing] }),
    });

    new AddChunkViewModifier(
      createQueryOutcome([older], [missingFromChunk]),
      20,
      'before',
    ).modify(view);

    expect(view.queryResults?.getFailures()).toEqual([missing, missingFromChunk]);
  });

  it('should keep the selected result', () => {
    const view = createView({
      query: createQuery(),
      queryResults: new QueryResults({ results: [older, shown], selectedIndex: 0 }),
    });

    new AddChunkViewModifier(createQueryOutcome([newer]), 20, 'after').modify(view);

    expect(view.queryResults?.getSelectedResult()).toBe(older);
  });

  it('should leave a query without a span untouched', () => {
    const query = new UnifiedQuery({ nodes: [createEventQuery('camera')] });
    const view = createView({
      query,
      queryResults: new QueryResults({ results: [shown] }),
    });

    new AddChunkViewModifier(createQueryOutcome([older]), 20, 'before').modify(view);

    expect(view.query).toBe(query);
    expect(view.queryResults?.getResults()).toEqual([older, shown]);
  });

  it.each([
    ['query', createView({ queryResults: new QueryResults({ results: [shown] }) })],
    ['results', createView({ query: createQuery() })],
  ])('should not change a view without %s', (_name, view) => {
    const query = view.query;
    const queryResults = view.queryResults;

    expect(
      new AddChunkViewModifier(createQueryOutcome([older]), 20, 'before').modify(view),
    ).toBe(false);

    expect(view.query).toBe(query);
    expect(view.queryResults).toBe(queryResults);
  });
});
