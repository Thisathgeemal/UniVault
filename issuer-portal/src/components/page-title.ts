import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

/** The browser tab: "Holders – UniVault Issuer portal", in the portal's language. */
export function usePageTitle(title: string): void {
  const { t } = useTranslation();
  const portal = `${t('app.brand')} ${t('app.roleTag')}`;
  useEffect(() => {
    document.title = `${title} – ${portal}`;
  }, [title, portal]);
}
