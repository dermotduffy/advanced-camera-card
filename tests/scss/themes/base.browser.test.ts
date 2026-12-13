import { assert, describe, expect, it } from 'vitest';

import type { PartialAdvancedCameraCardConfig } from '../../../src/config/types';
import { MountedCardFactory } from '../../browser/mounted-card';
import {
  createGenericCameraHASS,
  createStillImageCardConfig,
} from '../../browser/test-utils';

const getCardCornerRadius = async (
  ancestorProperties: Record<string, string>,
  config?: PartialAdvancedCameraCardConfig,
): Promise<string> => {
  const card = await MountedCardFactory.createFromSource(
    createStillImageCardConfig(config),
    createGenericCameraHASS(),
  );

  // Home Assistant sets a theme's variables on an element above the card, which
  // the card's container stands in for.
  const container = card.card.parentElement;
  assert(container);
  for (const [name, value] of Object.entries(ancestorProperties)) {
    container.style.setProperty(name, value);
  }

  await card.waitForRender(
    () => card.card.getAttribute('themes'),
    'the card being styled from its configuration',
  );
  return getComputedStyle(card.card).borderTopLeftRadius;
};

describe('the card border radius', () => {
  it("should follow Home Assistant's radius token when the theme sets no card radius", async () => {
    expect(await getCardCornerRadius({ '--ha-border-radius-lg': '20px' })).toBe('20px');
  });

  it('should be 12px when Home Assistant defines no radius token', async () => {
    expect(await getCardCornerRadius({ '--ha-border-radius-lg': 'initial' })).toBe(
      '12px',
    );
  });

  it("should follow the theme's card radius over Home Assistant's radius token", async () => {
    expect(
      await getCardCornerRadius({
        '--ha-card-border-radius': '6px',
        '--ha-border-radius-lg': '20px',
      }),
    ).toBe('6px');
  });

  it("should follow the card's own radius override over the theme's card radius", async () => {
    expect(
      await getCardCornerRadius(
        { '--ha-card-border-radius': '6px' },
        {
          view: {
            theme: { overrides: { '--advanced-camera-card-border-radius': '2px' } },
          },
        },
      ),
    ).toBe('2px');
  });

  it('should be square when rounded corners are disabled for performance', async () => {
    expect(
      await getCardCornerRadius(
        { '--ha-card-border-radius': '6px' },
        {
          performance: {
            features: { card_loading_indicator: false },
            style: { border_radius: false },
          },
        },
      ),
    ).toBe('0px');
  });
});
