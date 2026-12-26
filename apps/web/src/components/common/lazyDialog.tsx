'use client';

import {
  Component,
  Suspense,
  lazy,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { ResponsiveFormSheet } from './ResponsiveFormSheet';
import { ErrorState } from './ErrorState';

type CloseControl = { open: boolean; onClose: () => void };
type DialogControl = CloseControl | { open: boolean; onOpenChange: (open: boolean) => void };

function LoadingDialog({
  open,
  onClose,
  onRetry,
  onCloseAutoFocus,
}: CloseControl & { onRetry?: () => void; onCloseAutoFocus?: (event: Event) => void }) {
  const t = useTranslations('common');
  return (
    <ResponsiveFormSheet
      open={open}
      onOpenChange={(next) => !next && onClose()}
      onCloseAutoFocus={onCloseAutoFocus}
      title={t(onRetry ? 'errorTitle' : 'loading')}
      description={t('loading')}
    >
      {onRetry ? (
        <ErrorState message={t('queryLoadFailed')} onRetry={onRetry} />
      ) : (
        <div
          role="status"
          className="flex flex-col items-center justify-center gap-3 py-8 text-sm text-muted-foreground"
        >
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
          <p>{t('loading')}</p>
        </div>
      )}
    </ResponsiveFormSheet>
  );
}

class ChunkBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Import only on explicit intent. Cache module code, never form data. A mounted
 * instance retains its own draft after closing and never reopens on resolution.
 * Resolve the module into state so a fast import needn't transition through a
 * second modal (including Suspense's minimum fallback time). */
export function lazyDialog<P extends DialogControl>(
  load: () => Promise<{ default: ComponentType<P> }>,
  { delayFeedback = false } = {}
) {
  let ready: ComponentType<P> | undefined;
  let pending: ReturnType<typeof load> | undefined;
  function request() {
    pending ??= load().then(
      (entry) => {
        ready = entry.default;
        return entry;
      },
      (error) => {
        pending = undefined;
        throw error;
      }
    );
    return pending;
  }
  // Prefetching code never mounts a sheet or triggers any data reads. A real
  // open retries a missed prefetch, surfacing failures in the retry dialog.
  const warm = () => {
    void request().catch(() => {});
  };

  function LazyDialog(
    props: P & { preload?: boolean; onFallbackCloseAutoFocus?: (event: Event) => void }
  ) {
    const [activated, setActivated] = useState(false);
    const requested = props.open || props.preload;
    if (requested && !activated) setActivated(true);
    const [View, setView] = useState<ComponentType<P> | undefined>(() => ready);
    const [failed, setFailed] = useState(false);
    const [showLoading, setShowLoading] = useState(!delayFeedback);
    useEffect(() => {
      if (!activated || View || failed) return;
      let live = true;
      const timer = delayFeedback ? setTimeout(() => setShowLoading(true), 300) : undefined;
      void request().then(
        (entry) => {
          if (live) setView(() => entry.default);
        },
        () => {
          if (live) setFailed(true);
        }
      );
      return () => {
        live = false;
        clearTimeout(timer);
      };
    }, [activated, View, failed]);
    if (!activated) return null;

    const onClose = () => ('onClose' in props ? props.onClose() : props.onOpenChange(false));
    const control = { open: props.open, onClose, onCloseAutoFocus: props.onFallbackCloseAutoFocus };
    const retry = () => {
      ready = undefined;
      pending = undefined;
      setView(undefined);
      setFailed(false);
      setShowLoading(true);
    };
    const fallback = <LoadingDialog {...control} onRetry={retry} />;
    if (failed) return fallback;
    if (!View) return showLoading ? <LoadingDialog {...control} /> : null;
    return (
      <ChunkBoundary fallback={fallback}>
        <View {...(props as P)} />
      </ChunkBoundary>
    );
  }
  return Object.assign(LazyDialog, { warm });
}

/** Inline optional tools must not replace or block their containing form. */
export function lazyPanel<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  return function LazyPanel(props: P) {
    const t = useTranslations('common');
    const [entry, setEntry] = useState(() => ({ View: lazy(load), attempt: 0 }));
    return (
      <ChunkBoundary
        key={entry.attempt}
        fallback={
          <ErrorState
            message={t('queryLoadFailed')}
            onRetry={() => setEntry((prev) => ({ View: lazy(load), attempt: prev.attempt + 1 }))}
          />
        }
      >
        <Suspense
          fallback={
            <div
              role="status"
              className="flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground"
            >
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <p>{t('loading')}</p>
            </div>
          }
        >
          <entry.View {...props} />
        </Suspense>
      </ChunkBoundary>
    );
  };
}
