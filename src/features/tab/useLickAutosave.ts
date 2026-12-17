import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../../lib/store/StoreProvider';
import type { Lick } from '../../lib/store/types';

type SaveState = 'saved' | 'saving' | 'error';

/** 입력은 모아서 보내고, 이전 쓰기가 끝나기 전에는 다음 쓰기나 삭제를 시작하지 않는다. */
export function useLickAutosave(lickId: string) {
  const { store, bump } = useStore();
  const [status, setStatus] = useState<SaveState>('saved');
  const queue = useMemo(() => {
    let timer: number | undefined;
    let pending: Lick | undefined;
    let writing: Promise<void> | undefined;
    let deleting = false;

    const flush = () => {
      window.clearTimeout(timer);
      if (!pending || deleting) return;
      const snapshot = pending;
      pending = undefined;
      setStatus('saving');
      const write = () => store.upsertLick(snapshot);
      const current = (writing ? writing.then(write) : write()).then(
        () => {
          if (!pending && writing === current && !deleting) {
            setStatus('saved');
            bump();
          }
        },
        () => {
          if (!pending && writing === current && !deleting) {
            pending = snapshot;
            setStatus('error');
          }
        },
      );
      writing = current;
    };

    const schedule = (lick: Lick) => {
      if (deleting || lick.id !== lickId) return;
      pending = lick;
      setStatus('saving');
      window.clearTimeout(timer);
      timer = window.setTimeout(flush, 600);
    };

    const remove = async () => {
      if (deleting) return false;
      deleting = true;
      window.clearTimeout(timer);
      try {
        await writing;
        await store.deleteLick(lickId);
        pending = undefined;
        bump();
        return true;
      } catch {
        deleting = false;
        flush();
        return false;
      }
    };
    return { schedule, flush, remove };
  }, [store, lickId, bump]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') queue.flush();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', queue.flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', queue.flush);
      queue.flush();
    };
  }, [queue]);

  return { status, ...queue };
}
