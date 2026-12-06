import { useEffect, type DependencyList } from 'react';

export function useAsyncEffect(effect: () => Promise<void> | void, deps: DependencyList) {
  useEffect(() => {
    let active = true;
    const run = async () => {
      await Promise.resolve();
      if (active) await effect();
    };
    void run();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
