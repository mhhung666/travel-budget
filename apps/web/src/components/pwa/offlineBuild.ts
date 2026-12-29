export type OfflineBuild = { version: string; build: string };

/** Ask one specific worker for its own build. The page can be running a
 * different build from both the controller and the pending update. */
export function readOfflineBuild(
  worker: ServiceWorker,
  receive: (value: OfflineBuild) => void,
  unavailable?: () => void
) {
  let channel: MessageChannel;
  try {
    channel = new MessageChannel();
  } catch {
    // A missing or restricted channel must not prevent applying an update.
    unavailable?.();
    return;
  }
  const { port1, port2 } = channel;
  const timer = window.setTimeout(() => {
    close();
    unavailable?.();
  }, 3000);
  function close() {
    window.clearTimeout(timer);
    port1.onmessage = null;
    port1.close();
  }
  port1.onmessage = ({ data }) => {
    close();
    if (
      typeof data?.version === 'string' &&
      /^\d+\.\d+\.\d+$/.test(data.version) &&
      typeof data.build === 'string' &&
      /^[\w-]{8}$/.test(data.build)
    ) {
      receive({ version: data.version, build: data.build });
    } else {
      unavailable?.();
    }
  };
  try {
    worker.postMessage({ type: 'GET_OFFLINE_BUILD' }, [port2]);
  } catch {
    close();
    port2.close();
    unavailable?.();
    return;
  }
  return close;
}
