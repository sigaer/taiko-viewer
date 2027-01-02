import type { PublicationReference } from '../taiko-publication/client.ts';

type Message = Record<string, unknown>;

/** A bridge processes a single message at a time. Concurrent history reads share one lease. */
export function objectReader(send: (message: Message) => Promise<Message>) {
  let tail = Promise.resolve();
  function enqueue<T>(task: () => Promise<T>) {
    const read = tail.then(task);
    tail = read.then(
      () => undefined,
      () => undefined,
    );
    return read;
  }
  const daily = (window?: { from: string; to: string }) =>
    enqueue(() => send({ method: 'read-daily', namespace: 'v1-top20', window }));
  const object = (key: string, ref: PublicationReference, staged: boolean) =>
    enqueue(async () => {
      if (!Number.isSafeInteger(ref.bytes) || ref.bytes < 0 || ref.bytes > 64 * 1024 * 1024)
        throw Error('Invalid publication size');
      const bytes = Buffer.alloc(ref.bytes);
      let offset = 0;
      do {
        const response = await send({ method: 'read-object', key, offset, staged });
        if (
          response.bytes !== ref.bytes ||
          response.sha256 !== ref.sha256 ||
          response.offset !== offset ||
          typeof response.chunk !== 'string'
        )
          throw Error('Invalid publication reference');
        const chunk = Buffer.from(response.chunk, 'base64');
        if (
          chunk.toString('base64') !== response.chunk ||
          chunk.length !== Math.min(1024 ** 2, bytes.length - offset)
        )
          throw Error('Invalid publication chunk');
        offset += chunk.copy(bytes, offset);
      } while (offset < bytes.length);
      return bytes.toString('utf8');
    });
  // This request shares the object's lease and its serialized message queue.
  // The bridge selects the current head itself, never a caller-supplied hash.
  const nativeEvidence = (revision: string) =>
    enqueue(async () => {
      const result = await send({ method: 'read-native-evidence' });
      const hash = result.contentSha256;
      if (!/^[a-f0-9]{64}$/.test(revision) || result.revision !== revision ||
          (hash !== null && (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)))) {
        throw Error('Invalid native score evidence');
      }
      return hash === null ? null : { revision, contentSha256: hash };
    });
  return { daily, object, nativeEvidence };
}
