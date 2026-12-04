import { expect, it } from 'vitest';

import { SetQueryPreserveSelectionViewModifier } from '../../../../src/card-controller/view/modifiers/set-query-preserve-selection';
import { QueryResults } from '../../../../src/view/query-results';
import { UnifiedQuery } from '../../../../src/view/unified-query';
import { createView, generateViewMediaArray } from '../../../view/test-utils';

it('should set the query and results', () => {
  const view = createView();
  const query = new UnifiedQuery();
  const queryResults = new QueryResults();

  new SetQueryPreserveSelectionViewModifier({ query, queryResults }).modify(view);

  expect(view.query).toBe(query);
  expect(view.queryResults).toBe(queryResults);
});

it('should select the result that the view has selected', () => {
  const media = generateViewMediaArray({ count: 3 });
  const view = createView({
    queryResults: new QueryResults({ results: media.slice(1), selectedIndex: 0 }),
  });
  const queryResults = new QueryResults({ results: media, selectedIndex: 2 });

  new SetQueryPreserveSelectionViewModifier({ queryResults }).modify(view);

  expect(view.queryResults?.getSelectedResult()).toBe(media[1]);
});

it('should keep the selection of the new results when they do not include the result that the view has selected', () => {
  const media = generateViewMediaArray({ count: 3 });
  const view = createView({
    queryResults: new QueryResults({ results: [media[0]], selectedIndex: 0 }),
  });
  const queryResults = new QueryResults({ results: media.slice(1), selectedIndex: 1 });

  new SetQueryPreserveSelectionViewModifier({ queryResults }).modify(view);

  expect(view.queryResults?.getSelectedResult()).toBe(media[2]);
});

it('should set the query of a view without results', () => {
  const view = createView();
  const query = new UnifiedQuery();

  new SetQueryPreserveSelectionViewModifier({ query }).modify(view);

  expect(view.query).toBe(query);
  expect(view.queryResults).toBeNull();
});
