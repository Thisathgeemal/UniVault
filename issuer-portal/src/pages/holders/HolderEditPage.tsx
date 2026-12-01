/**
 * Change a holder record (/holders/:holderId/edit, officer + admin): the registration form with the record's details.
 * The reference is shown, not changed. Only the claims that differ are sent, with the version the form started from; if
 * somebody else changed the record meanwhile (409), nothing is saved and the latest version can be loaded.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, useToast } from '@univault/portal-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { CREDENTIALS_QUERY_KEY } from '../../api/credentials.js';
import {
  fetchHolder,
  HOLDERS_QUERY_KEY,
  updateHolder,
  type HolderDetail,
} from '../../api/holders.js';
import { useAuth } from '../../auth/auth-context.js';
import { changedClaims, formStateOf } from '../../holders/form-model.js';
import { HolderForm } from '../../holders/HolderForm.js';
import { HolderLoadError, HolderLoading } from './HolderLoadState.js';

export function HolderEditPage() {
  const { holderId = '' } = useParams();
  const { api } = useAuth();
  // Its own copy, never refetched behind the form: the version must be the one the form was filled from
  const holder = useQuery({
    queryKey: [...HOLDERS_QUERY_KEY, 'edit', holderId],
    queryFn: ({ signal }) => fetchHolder(api, holderId, signal),
    staleTime: Infinity,
    gcTime: 0, // holds claims
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  if (holder.isError) {
    return <HolderLoadError error={holder.error} onRetry={() => void holder.refetch()} />;
  }
  if (!holder.data) return <HolderLoading />;
  return (
    <EditForm
      key={`${holder.data.id}:${holder.data.version}`}
      holder={holder.data}
      onReload={async () => {
        await holder.refetch();
      }}
    />
  );
}

function EditForm({ holder, onReload }: { holder: HolderDetail; onReload: () => Promise<void> }) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const type = holder.credentialType;
  const [initial] = useState(() => formStateOf(type, holder.claims, holder.externalRef));
  const page = `/holders/${holder.id}`;

  return (
    <HolderForm
      type={type}
      initial={initial}
      referenceReadOnly
      texts={{
        title: t('holders.edit.title', { name: holder.fullName }),
        description: t('holders.detail.reference', { ref: holder.externalRef }),
        submit: t('holders.edit.submit'),
        submitting: t('holders.edit.submitting'),
        failed: t('holders.edit.failed'),
      }}
      cancelTo={page}
      save={(claims) => {
        const changes = changedClaims(type, holder.claims, claims);
        if (Object.keys(changes).length === 0) return Promise.resolve(holder);
        return updateHolder(api, holder.id, { version: holder.version, claims: changes });
      }}
      onSaved={(saved) => {
        const changed = saved.version !== holder.version;
        if (changed) {
          queryClient.setQueryData([...HOLDERS_QUERY_KEY, 'detail', saved.id], saved);
          void queryClient.invalidateQueries({ queryKey: [...HOLDERS_QUERY_KEY, 'list'] });
          void queryClient.invalidateQueries({ queryKey: CREDENTIALS_QUERY_KEY }); // names
        }
        toast.show({
          message: changed
            ? t('holders.edit.success', { name: saved.fullName })
            : t('holders.edit.noChanges'),
        });
        // the holder page then asks to reissue an active credential
        void navigate(page, changed ? { state: { detailsChanged: true } } : {});
      }}
      renderConflict={(error) =>
        error.code === 'HOLDER_CHANGED' ? (
          <Alert
            variant="destructive"
            role="alert"
            className="mb-6 flex flex-wrap items-center justify-between gap-3"
          >
            <p className="font-medium">{t('holders.edit.conflict')}</p>
            <Button variant="secondary" onClick={() => void onReload()}>
              {t('holders.edit.reload')}
            </Button>
          </Alert>
        ) : null
      }
    />
  );
}
