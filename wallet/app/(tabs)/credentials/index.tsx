import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  CredentialCard,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  UnreadableCredentialCard,
  useToast,
} from '../../../src/components';
import { walletStatusOf } from '../../../src/credentials/status';
import { ROUTES } from '../../../src/navigation/routes';
import { useVaultList } from '../../../src/vault/use-vault';
import * as vault from '../../../src/vault/vault';

/**
 * Credentials tab root: the vault's list (src/vault). A credential that cannot be read, or whose
 * file is missing, is an error card of its own; the others work as usual.
 */
export default function CredentialsScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const toast = useToast();
  const { data, reload } = useVaultList();

  const remove = async (id: string) => {
    try {
      await vault.remove(id);
    } catch {
      toast.show({ message: t('credentials.unreadable.removeFailed'), tone: 'danger' });
    }
    await reload();
  };

  if (data.state === 'loading') {
    return (
      <Screen testID="credentials-screen">
        <LoadingState testID="credentials-loading" />
      </Screen>
    );
  }

  if (data.state !== 'ready') {
    return (
      <Screen testID="credentials-screen">
        <ErrorState
          message={t('credentials.loadFailed')}
          onRetry={() => void reload()}
          testID="credentials-failed"
        />
      </Screen>
    );
  }

  if (data.value.length === 0) {
    return (
      <Screen testID="credentials-screen">
        <EmptyState
          icon="wallet-outline"
          title={t('credentials.emptyTitle')}
          message={t('credentials.emptyMessage')}
        />
      </Screen>
    );
  }

  return (
    <Screen testID="credentials-screen">
      {data.value.map((item) =>
        item.state === 'readable' ? (
          <CredentialCard
            key={item.id}
            testID={`credential-${item.id}`}
            issuerName={item.summary.issuerName}
            typeLabel={t(`credentialTypes.${item.summary.credentialType}`)}
            holderName={item.summary.holderDisplayName}
            expiresAt={item.summary.expiresAt}
            status={walletStatusOf(item.summary)}
            onPress={() => router.push(ROUTES.credential(item.id))}
          />
        ) : (
          <UnreadableCredentialCard
            key={item.id}
            testID={`${item.state}-${item.id}`}
            problem={item.state}
            {...(item.state === 'missing'
              ? {
                  details: `${t(`credentialTypes.${item.summary.credentialType}`)} · ${item.summary.issuerName}`,
                }
              : {})}
            onRemove={() => remove(item.id)}
          />
        ),
      )}
    </Screen>
  );
}
