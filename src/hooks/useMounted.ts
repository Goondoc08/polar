import { useCallback, useEffect, useRef } from 'react';

/** Tells a slow call whether its screen is still up: one that was left must not pull the learner elsewhere. */
export function useMounted(): () => boolean {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useCallback(() => mounted.current, []);
}
