/**
 * New verification (/verify): choose an enabled template, then its live screen with the QR code (Decisions 041 and
 * 042). The QR content is only in this page's state: the same session opened from Active verifications has none.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiErrorMessage, PageHeader, QueryProblem } from '@univault/portal-core';
import { Alert, Button, buttonVariants, EmptyState, FullPageSpinner } from '@univault/portal-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { Timed } from '@univault/portal-core';
import { createSession, type CreatedSession, type SessionStatus } from '../api/sessions.js';
import { fetchTemplates, TEMPLATES_QUERY_KEY, type RequestTemplate } from '../api/templates.js';
import { useAuth } from '../portal.js';
import { LiveSession } from '../verify/LiveSession.js';
import { TemplateChoice } from '../verify/TemplateChoice.js';

export function VerifyPage() {
  const { t } = useTranslation();
  const { api, user } = useAuth();
  const queryClient = useQueryClient();
  const queryKey = [...TEMPLATES_QUERY_KEY, user?.organisation.id];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchTemplates(api, signal),
    enabled: user !== null,
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<unknown>(null);
  // Only here: the QR content is never asked for again (src/api/sessions.ts)
  const [session, setSession] = useState<Timed<CreatedSession> | null>(null);

  const start = async (templateId: string) => {
    setStarting(true);
    setProblem(null);
    try {
      setSession(await createSession(api, templateId));
    } catch (error) {
      setProblem(error);
      setSession(null);
      // e.g. an administrator disabled it meanwhile
      void queryClient.invalidateQueries({ queryKey });
    }
    setStarting(false);
  };

  const enabled = query.data?.filter((template) => template.enabled);
  const template = enabled?.find(({ id }) => id === selected);
  // not a template that is gone from the list
  const running = session && query.data?.find(({ id }) => id === session.value.templateId);

  return (
    <>
      <PageHeader title={t('nav.newVerification')} description={t('verify.description')} />
      {query.isError ? (
        <QueryProblem
          title={t('templates.loadFailed')}
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : !enabled ? (
        <FullPageSpinner label={t('templates.loading')} />
      ) : session && running ? (
        <LiveSession
          key={session.value.sessionId}
          sessionId={session.value.sessionId}
          initial={initialStatus(session, running)}
          qrContent={session.value.qrContent}
          starting={starting}
          onNew={() => void start(running.id)}
          onStartNew={() => setSession(null)}
        />
      ) : enabled.length === 0 ? (
        <EmptyState
          title={t('verify.none.title')}
          description={t(
            user?.role === 'admin' ? 'verify.none.administrator' : 'verify.none.officer',
          )}
          action={
            <Link to="/templates" className={buttonVariants({ variant: 'secondary' })}>
              {t('nav.requestTemplates')}
            </Link>
          }
        />
      ) : (
        <div className="flex flex-col items-start gap-6">
          <TemplateChoice templates={enabled} selected={selected} onSelect={setSelected} />
          {problem ? <StartProblem error={problem} /> : null}
          <Button
            disabled={!template || starting}
            aria-busy={starting || undefined}
            onClick={() => void start(template!.id)}
          >
            {starting ? t('verify.starting') : t('verify.start')}
          </Button>
        </div>
      )}
    </>
  );
}

/** What the creation already says: the live screen's first poll asks with its version. */
function initialStatus(
  { value, offsetMs }: Timed<CreatedSession>,
  template: RequestTemplate,
): Timed<SessionStatus> {
  return {
    offsetMs,
    value: {
      id: value.sessionId,
      state: value.status,
      version: value.version,
      templateId: value.templateId,
      templateName: template.name,
      createdAt: value.createdAt,
      expiresAt: value.expiresAt,
      serverTime: value.serverTime,
      requestRetrievedAt: null,
      responseReceivedAt: null,
      completedAt: null,
      outcome: null,
    },
  };
}

function StartProblem({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const code = error instanceof ApiError ? error.code : null;
  const own =
    code === 'TEMPLATE_NOT_ENABLED' || code === 'TEMPLATE_NOT_FOUND'
      ? t('verify.errors.notEnabled')
      : code === 'ISSUER_KEY_UNAVAILABLE'
        ? t('verify.errors.noKey')
        : null;
  const { message, reference } = apiErrorMessage(error, t);
  return (
    <Alert variant="destructive" role="alert">
      <p className="font-medium">{t('verify.errors.start')}</p>
      <p>{own ?? message}</p>
      {!own && reference ? <p className="font-mono text-caption">{reference}</p> : null}
    </Alert>
  );
}
