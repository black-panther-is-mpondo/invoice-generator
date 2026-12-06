// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { App } from '@/app/App';

afterEach(cleanup);

it('shows the application name and foundation status', () => {
  render(<App />);

  const main = within(screen.getByRole('main'));
  expect(
    main.getByRole('heading', { level: 1, name: 'Invoice Generator' })
      .textContent,
  ).toBe('Invoice Generator');
  expect(main.queryByText('Application foundation is running.')).not.toBeNull();
});
