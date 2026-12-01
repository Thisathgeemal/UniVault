/**
 * Register a holder (/holders/new, officer + admin): the form of the signed-in issuer's type (employer → employee /
 * Employment credential, bank → customer / KYC credential).
 */
import { useQueryClient } from '@tanstack/react-query';
import { Alert, useToast } from '@univault/portal-ui';
import type { CredentialTypeName } from '@univault/claims-validation';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { DASHBOARD_SUMMARY_QUERY_KEY } from '../../api/dashboard.js';
import { createHolder, HOLDERS_QUERY_KEY } from '../../api/holders.js';
import { useAuth } from '../../auth/auth-context.js';
import {
  CREDENTIAL_TYPE_OF_ISSUER,
  initialFormState,
  RECORD_TYPE_OF,
} from '../../holders/form-model.js';
import { HolderForm } from '../../holders/HolderForm.js';

export function HolderRegisterPage() {
  const { user } = useAuth();
  if (!user) return null;
  const type = CREDENTIAL_TYPE_OF_ISSUER[user.issuer.type];
  return <RegisterForm key={type} type={type} />;
}

function RegisterForm({ type }: { type: CredentialTypeName }) {
  const { t } = useTranslation();
  const { api } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [initial] = useState(() => initialFormState(type));
  const employee = RECORD_TYPE_OF[type] === 'employee';

  return (
    <HolderForm
      type={type}
      initial={initial}
      texts={{
        title: employee ? t('holders.register.titleEmployee') : t('holders.register.titleCustomer'),
        description: t('holders.register.description', {
          credential: t(`credentialTypes.${type}`),
        }),
        submit: t('holders.register.submit'),
        submitting: t('holders.register.submitting'),
        failed: t('holders.register.failed'),
      }}
      cancelTo="/holders"
      save={(claims, externalRef) =>
        createHolder(api, { claims, ...(!employee && externalRef ? { externalRef } : {}) })
      }
      onSaved={(holder) => {
        queryClient.setQueryData([...HOLDERS_QUERY_KEY, 'detail', holder.id], holder);
        void queryClient.invalidateQueries({ queryKey: [...HOLDERS_QUERY_KEY, 'list'] });
        void queryClient.invalidateQueries({ queryKey: DASHBOARD_SUMMARY_QUERY_KEY });
        toast.show({ message: t('holders.register.success', { name: holder.fullName }) });
        void navigate(`/holders/${holder.id}`);
      }}
      renderConflict={(error) => {
        if (error.code !== 'HOLDER_ALREADY_EXISTS') return null;
        const id = (error.details as { holderId?: unknown } | undefined)?.holderId;
        return (
          <Alert variant="destructive" role="alert" className="mb-6 flex flex-col gap-1">
            <p className="font-medium">{t('holders.register.conflict')}</p>
            {typeof id === 'string' ? (
              <Link to={`/holders/${id}`} className="font-medium underline underline-offset-2">
                {t('holders.register.conflictLink')}
              </Link>
            ) : null}
          </Alert>
        );
      }}
    />
  );
}
