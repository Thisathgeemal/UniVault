/** LanguageSelect (Decision 094): a labelled native select, options in their own language, both looks. */
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LanguageSelect } from '../src/index.js';

const OPTIONS = [
  { value: 'en', label: 'English' },
  { value: 'si', label: 'සිංහල' },
];

describe('LanguageSelect', () => {
  it('is a select named by its hidden label, each option marked with its language', async () => {
    const onChange = vi.fn();
    render(<LanguageSelect label="Language" value="en" options={OPTIONS} onChange={onChange} />);
    const select = screen.getByRole('combobox', { name: 'Language' });
    expect(select).toHaveValue('en');
    expect(screen.getByText('Language')).toHaveClass('sr-only');
    expect(screen.getByRole('option', { name: 'සිංහල' })).toHaveAttribute('lang', 'si');
    expect(select).toHaveClass('pl-4', 'bg-surface');

    await userEvent.setup().selectOptions(select, 'si');
    expect(onChange).toHaveBeenCalledWith('si');
  });

  it('on navy: the icon is decorative and the on-brand look is used', () => {
    const { container } = render(
      <LanguageSelect
        label="Language"
        value="si"
        options={OPTIONS}
        onChange={() => undefined}
        icon={<svg data-testid="globe" />}
        onBrand
        className="ml-2"
      />,
    );
    const select = screen.getByRole('combobox', { name: 'Language' });
    expect(select).toHaveValue('si');
    expect(select).toHaveClass('pl-9', 'text-on-brand');
    expect(screen.getByTestId('globe').parentElement).toHaveAttribute('aria-hidden', 'true');
    expect(container.firstChild).toHaveClass('ml-2');
  });
});
