import { useTranslation } from 'react-i18next';
import { Badge } from './Badge';

/**
 * "May be out of date": next to a StatusBadge, never instead of it (the badge keeps the last known
 * state). Expired colours with its own icon and words, in its own pill.
 */
export function StaleMarker({ testID = 'stale-marker' }: { testID?: string }) {
  const { t } = useTranslation();
  return <Badge tone="expired" icon="warning-outline" label={t('stale.marker')} testID={testID} />;
}
