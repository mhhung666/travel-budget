import type { ReactNode } from 'react';

/** Preserve scroll geometry and form state on cancellation. Hide the old layer
 * as a unit so inherited visibility transitions cannot expose its children. */
export function NavigationPreview({
  children,
  preview,
  tripTab = false,
}: {
  children: ReactNode;
  preview: ReactNode;
  tripTab?: boolean;
}) {
  return (
    <>
      {preview && (
        <div
          // The pending tab already announces the destination and owns the progress bar.
          aria-hidden={tripTab || undefined}
          className={
            tripTab
              ? 'sticky top-[calc(var(--offline-inset,0px)+var(--trip-space-header-height,0px))] z-10 h-0 md:top-[calc(4rem+var(--offline-inset,0px)+var(--trip-space-header-height,0px))] [&_.page-placeholder]:before:hidden'
              : 'sticky top-[calc(3.5rem+max(var(--offline-inset,0px),env(safe-area-inset-top)))] z-10 h-0 md:top-[calc(4rem+var(--offline-inset,0px))]'
          }
        >
          {preview}
        </div>
      )}
      <div
        inert={!!preview}
        className={
          preview ? 'pointer-events-none opacity-0 transition-none' : 'contents transition-none'
        }
      >
        {children}
      </div>
    </>
  );
}
