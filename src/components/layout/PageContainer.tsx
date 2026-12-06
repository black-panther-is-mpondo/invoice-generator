import type { PropsWithChildren } from 'react';

type PageContainerProps = PropsWithChildren<{
  title: string;
  description?: string;
}>;

export function PageContainer({
  title,
  description,
  children,
}: PageContainerProps) {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-8 sm:py-10 xl:px-12">
      <div className="space-y-2">
        <h1 className="text-2xl leading-tight font-semibold tracking-tight sm:text-3xl">
          {title}
        </h1>
        {description && (
          <p className="max-w-prose text-sm leading-6 text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {children && <div className="mt-8">{children}</div>}
    </div>
  );
}
