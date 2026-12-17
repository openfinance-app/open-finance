import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import PremiumPage from './PremiumPage';
import i18n from '@/test/i18n-test';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';

describe('PremiumPage', () => {
  beforeEach(() => {
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('includes bank sync and all paid features from the first day of the trial', () => {
    renderWithProviders(<PremiumPage />);
    expect(screen.getByRole('heading', { level: 1, name: 'Premium' })).toBeVisible();
    expect(
      screen.getByText(/every OpenFinance Cloud feature.*bank sync.*one-month free trial/i)
    ).toBeVisible();
    expect(screen.getByText(/Joining the waitlist is free/)).toBeVisible();
    expect(screen.getByRole('heading', { name: /up to 3 accounts/ })).toBeVisible();
    expect(screen.getByText(/daily transaction updates/i)).toHaveTextContent(
      /first day of your trial.*up to 4 balance refreshes per account each month, including manual refreshes/
    );
    expect(screen.queryByText(/lifetime|coming soon/i)).not.toBeInTheDocument();
  });

  it('explains the same trial and bank sync limits in French', async () => {
    await i18n.changeLanguage('fr');
    renderWithProviders(<PremiumPage />);
    expect(
      screen.getByText(/mois d’essai gratuit.*toutes les fonctionnalités.*synchronisation bancaire/)
    ).toBeVisible();
    expect(screen.getByText(/Dès le premier jour de l’essai/)).toHaveTextContent(
      /4 fois par compte et par mois, actualisations manuelles comprises/
    );
  });

  it.each([
    {
      lang: 'en',
      join: 'Join the waitlist',
      prices: ['€7.99', '€63.99', '€79.99'],
      renewal: 'Renews at €79.99 a year',
      saving: '€15.89',
    },
    {
      lang: 'fr',
      join: 'Rejoindre la liste d’attente',
      prices: ['7,99 €', '63,99 €', '79,99 €'],
      renewal: 'Puis 79,99 € par an',
      saving: '15,89 €',
    },
  ])('links each EUR plan directly to its $lang waitlist option', async options => {
    await i18n.changeLanguage(options.lang);
    renderWithProviders(<PremiumPage />);
    const links = screen.getAllByRole('link', { name: new RegExp(options.join) });
    expect(links).toHaveLength(3);
    const cards = screen.getAllByRole('region');
    ['monthly', 'founder', 'yearly'].forEach((plan, index) => {
      const card = within(cards[index]);
      expect(card.getByText(options.prices[index])).toBeVisible();
      const link = card.getByRole('link');
      expect(link).toHaveAttribute(
        'href',
        `https://www.openfinancecloud.com/${options.lang}?plan=${plan}#waitlist`
      );
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      expect(link).toHaveAccessibleName(
        expect.stringContaining(card.getByRole('heading').textContent!)
      );
    });
    expect(cards[1]).toHaveTextContent(options.renewal);
    expect(cards[1]).toHaveTextContent(/100/);
    expect(cards[1]).toHaveTextContent(/20\s?%/);
    expect(cards[2]).toHaveTextContent(options.saving);
  });
});
