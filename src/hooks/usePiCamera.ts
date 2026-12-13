import { fetch } from 'expo/fetch';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { readMjpeg } from '../api/mjpeg';

export function usePiCamera(url?: string) {
  const [active, setActive] = useState(AppState.currentState !== 'background');
  const [frame, setFrame] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    setFrame(null);
    setError(null);
    if (!active || !url) return;
    let closed = false;
    let controller: AbortController;
    let retry: ReturnType<typeof setTimeout>;

    const connect = async () => {
      controller = new AbortController();
      const { signal } = controller;
      const timeout = () => controller.abort();
      let timer = setTimeout(timeout, 6000);
      try {
        const response = await fetch(url, { signal });
        await readMjpeg(response, signal, uri => {
          clearTimeout(timer);
          timer = setTimeout(timeout, 3000);
          setError(null);
          setFrame(uri);
        });
      } catch (cause) {
        if (closed) return;
        const reason = signal.aborted ? 'No frames received' : String(cause);
        setError(`${reason}\n${url}\nRetrying…`);
      } finally {
        clearTimeout(timer);
        controller.abort();
        if (!closed) {
          setFrame(null);
          retry = setTimeout(connect, 2000);
        }
      }
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      controller.abort();
    };
  }, [active, url]);

  return { frame, error };
}
