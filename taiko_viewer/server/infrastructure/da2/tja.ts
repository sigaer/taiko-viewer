import { createConnection } from 'node:net';

export function tjaCalculation(encoding: string, calibration: string, file: Buffer) {
  return new Promise<string>((resolve, reject) => {
    const socket = createConnection('/run/taiko-da2-tja.sock');
    const chunks: Buffer[] = [];
    let size = 0;
    socket.setTimeout(30_000, () => socket.destroy(Error('TJA timeout')));
    socket.once('connect', () => {
      socket.write(encoding + '\n' + calibration);
      socket.end(file);
    });
    socket.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 128 * 1024) socket.destroy(Error('TJA output too large'));
      else chunks.push(chunk);
    });
    socket.once('error', reject);
    socket.once('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}
