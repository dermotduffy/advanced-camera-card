import { assert, describe, expect, it, onTestFinished, vi } from 'vitest';

import { AdvancedCameraCardSelect } from '../../src/components/select';
import { clickElement, deepQuery } from '../browser/dom';

customElements.define('advanced-camera-card-select', AdvancedCameraCardSelect);

describe('AdvancedCameraCardSelect', () => {
  it('should let the user pick the last option outside a short scrolling drawer', async () => {
    const drawer = document.createElement('div');
    Object.assign(drawer.style, {
      height: '80px',
      width: '240px',
      overflow: 'auto',
    });
    const select = document.createElement('advanced-camera-card-select');
    select.label = 'When';
    select.options = ['Today', 'Yesterday', 'Week', 'Month', 'Custom'].map((label) => ({
      label,
      value: label.toLowerCase(),
    }));
    drawer.append(select);
    document.body.append(drawer);
    onTestFinished(() => drawer.remove());

    await select.updateComplete;
    const trigger = await vi.waitFor(() => {
      const element = deepQuery(select, '[slot="trigger"]');
      assert(element);
      return element;
    });
    await clickElement(trigger);

    const custom = deepQuery(select, 'gr-menu-item[value="custom"]');
    assert(custom);
    await vi.waitFor(() => {
      const rect = custom.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      expect(y).toBeGreaterThan(drawer.getBoundingClientRect().bottom);
      expect(document.elementFromPoint(x, y)).toBe(select);
    });

    await clickElement(custom);
    await vi.waitFor(() => expect(select.value).toBe('custom'));
  });
});
