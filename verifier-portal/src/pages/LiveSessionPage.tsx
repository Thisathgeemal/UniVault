/**
 * One verification's live screen opened from Active verifications (/sessions/:sessionId, Decision 042). Without the QR
 * code: it is shown only on the screen where the verification was started (the QR content is never asked for again).
 */
import { PageHeader } from '@univault/portal-core';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { LiveSession } from '../verify/LiveSession.js';

export function LiveSessionPage() {
  const { t } = useTranslation();
  const { sessionId = '' } = useParams();
  const navigate = useNavigate();
  return (
    <>
      <PageHeader title={t('nav.activeVerifications')} />
      <LiveSession
        key={sessionId}
        sessionId={sessionId}
        backToList
        onStartNew={() => void navigate('/verify')}
      />
    </>
  );
}
