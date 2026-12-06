import { useEffect, useRef, useState } from 'react';
import { useWorkspace } from '@/app/providers/ledger-context';
import { canRetryRequest, ledgerMessage } from '@/application/workspace';

type Request = () => Promise<() => void>;

export function useRequest() {
  const { refresh } = useWorkspace();
  const runningRef = useRef(false);
  const unresolvedRef = useRef<Request | undefined>(undefined);
  const mountedRef = useRef(false);
  const [state, setState] = useState<{
    pending?: boolean;
    error?: string;
    retry?: Request;
  }>({});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function run(request: Request) {
    if (runningRef.current) return;
    runningRef.current = true;
    setState({ pending: true });
    try {
      const complete = await request();
      await refresh();
      unresolvedRef.current = undefined;
      if (mountedRef.current) {
        setState({});
        complete();
      }
    } catch (error) {
      void refresh();
      const retry = canRetryRequest(error) ? request : undefined;
      unresolvedRef.current = retry;
      if (mountedRef.current) setState({ error: ledgerMessage(error), retry });
    } finally {
      runningRef.current = false;
    }
  }

  return {
    ...state,
    submit: (request: Request) => {
      if (!unresolvedRef.current) void run(request);
    },
    retry: state.retry ? () => void run(state.retry!) : undefined,
    clearError: () => setState((current) => ({ ...current, error: undefined })),
  };
}
