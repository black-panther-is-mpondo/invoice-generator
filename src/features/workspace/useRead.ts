import { useEffect, useState } from 'react';

type ReadState<T> =
  | { kind: 'loading' }
  | { kind: 'error'; error: unknown }
  | { kind: 'ready'; value: T };

export function useRead<T>(read: () => Promise<T>) {
  const [result, setResult] = useState<{
    read: typeof read;
    state: ReadState<T>;
    previous?: T;
  }>();
  useEffect(() => {
    let current = true;
    void read().then(
      (value) => {
        if (current)
          setResult({ read, state: { kind: 'ready', value }, previous: value });
      },
      (error: unknown) => {
        if (current)
          setResult((prior) => ({
            read,
            state: { kind: 'error', error },
            previous: prior?.previous,
          }));
      },
    );
    return () => {
      current = false;
    };
  }, [read]);
  return {
    state:
      result?.read === read ? result.state : ({ kind: 'loading' } as const),
    previous: result?.previous,
  };
}
