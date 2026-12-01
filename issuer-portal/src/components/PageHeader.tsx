/** portal-ui's page header, and the same title in the browser tab (WCAG 2.4.2). */
import { PageHeader as Header, type PageHeaderProps } from '@univault/portal-ui';
import { usePageTitle } from './page-title.js';

export function PageHeader(props: PageHeaderProps) {
  usePageTitle(props.title);
  return <Header {...props} />;
}
