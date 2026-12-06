import { Link } from 'react-router';

import { PageContainer } from '@/components/layout/PageContainer';
import { WorkspaceGate } from '@/features/workspace/WorkspaceGate';

export function PlaceholderPage({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <PageContainer title={title} description={description}>
      <WorkspaceGate>{() => null}</WorkspaceGate>
    </PageContainer>
  );
}

export function NotFoundPage() {
  return (
    <PageContainer
      title="Page not found"
      description="The address does not match an application page."
    >
      <Link className="button" to="/">
        Return to Overview
      </Link>
    </PageContainer>
  );
}
