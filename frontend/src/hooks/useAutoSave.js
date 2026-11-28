import { useCallback, useEffect, useRef, useState } from 'react';
import useDebounce from './useDebounce';

function useLatest(value) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  }, [value]);
  return ref;
}

/**
 * Debounced autosave. `saveFn` receives the latest payload and must return
 * a promise. Status is one of 'idle' | 'pending' | 'saving' | 'saved' | 'error'.
 */
export default function useAutoSave(payload, saveFn, { delay = 1200, enabled = true } = {}) {
  const [status, setStatus] = useState('idle');
  const [message, setMessage] = useState('');
  const debounced = useDebounce(payload, delay);
  const firstRun = useRef(true);
  // Enabling autosave is not an edit. Without this guard, flipping `enabled`
  // after hydration saves the pre-hydration (empty) payload and can wipe a tree.
  const wasEnabled = useRef(enabled);
  const latest = useLatest(payload);
  const saveRef = useLatest(saveFn);

  const saveNow = useCallback(async () => {
    if (!enabled || !saveRef.current) return false;
    setStatus('saving');
    try {
      await saveRef.current(latest.current);
      setStatus('saved');
      setMessage('All changes saved');
      return true;
    } catch (err) {
      setStatus('error');
      setMessage(err?.message || 'Save failed');
      return false;
    }
  }, [enabled, latest, saveRef]);

  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      wasEnabled.current = enabled;
      return undefined;
    }
    if (!enabled) {
      wasEnabled.current = false;
      return undefined;
    }
    if (!wasEnabled.current) {
      wasEnabled.current = true;
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setStatus('saving');
      try {
        await saveRef.current(debounced);
        if (!cancelled) {
          setStatus('saved');
          setMessage('All changes saved');
        }
      } catch (err) {
        if (!cancelled) {
          setStatus('error');
          setMessage(err?.message || 'Save failed');
        }
      }
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [debounced, enabled, saveRef]);

  const pending = debounced !== payload;
  const visibleStatus = pending && status !== 'saving' && status !== 'error' ? 'pending' : status;

  return { status: visibleStatus, message, saveNow };
}
