import { expect, it } from 'vitest';
import { scriptIn } from '../src/lib/update.js';

it('finds which build a page belongs to', () => {
  expect(scriptIn('<script type="module" crossorigin src="/assets/index-CjTV_f-C.js"></script>')).toBe('/assets/index-CjTV_f-C.js');
  expect(scriptIn('https://example.com/assets/index-CjTV_f-C.js')).toBe('/assets/index-CjTV_f-C.js');
  expect(scriptIn('<script src="/src/main.jsx"></script>')).toBeNull();
});
