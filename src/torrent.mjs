import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Accept BTIH only. Do not forward arbitrary web seeds, trackers or output names.
export function infoHash(input) {
  if (/^[0-9a-f]{40}$/i.test(input)) return input.toLowerCase();
  const xt = new URL(input).searchParams.get('xt') || '';
  const match = xt.match(/^urn:btih:([0-9a-f]{40})$/i);
  if (!match) throw new Error('A magnet must have a 40-digit hexadecimal BTIH');
  return match[1].toLowerCase();
}

function outputFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && !/\.(aria2|torrent)$/i.test(f.name))
    .map((f) => {
      const path = join(f.parentPath, f.name);
      return { path, bytes: statSync(path).size };
    })
    .sort((a, b) => b.bytes - a.bytes);
}

export async function downloadTorrent(hash, { dir, signal, onProgress }) {
  if (!/^[0-9a-f]{40}$/.test(hash)) throw new Error('Invalid info hash');
  signal.throwIfAborted();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const args = [
    '--no-conf=true',
    '--dir=' + dir,
    '--seed-time=0',
    '--allow-overwrite=false',
    '--auto-file-renaming=false',
    '--check-integrity=true',
    '--file-allocation=none',
    '--bt-save-metadata=true',
    '--bt-load-saved-metadata=true',
    '--bt-stop-timeout=120',
    '--enable-dht=true',
    '--dht-entry-point=dht.transmissionbt.com:6881',
    '--enable-color=false',
    '--human-readable=false',
    '--summary-interval=1',
    '--show-console-readout=true',
    '--console-log-level=warn',
    '--disable-ipv6=true',
    '--stop-with-process=' + process.pid,
    'magnet:?xt=urn:btih:' + hash,
  ];
  await new Promise((resolve, reject) => {
    const child = spawn('aria2c', args, { stdio: ['ignore', 'pipe', 'pipe'], cwd: dir });
    let force;
    const stop = () => {
      child.kill('SIGINT');
      force = setTimeout(() => child.kill('SIGKILL'), 5000);
    };
    signal.addEventListener('abort', stop, { once: true });
    function read(chunk) {
      for (const m of String(chunk).matchAll(/\[#\w+\s+(\d+)B?\/(\d+)B?\(/g)) {
        if (+m[2]) onProgress({ received: +m[1], total: +m[2] });
      }
    }
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.once('error', (e) =>
      reject(e.code === 'ENOENT' ? new Error('Install aria2 to download magnets') : e),
    );
    child.once('close', (code) => {
      clearTimeout(force);
      signal.removeEventListener('abort', stop);
      if (signal.aborted) reject(signal.reason);
      else if (code !== 0)
        reject(
          new Error(
            'aria2 stopped (exit ' + code + '). Check peer availability and disk space, then resume.',
          ),
        );
      else resolve();
    });
  });
  const files = outputFiles(dir);
  if (!files.length) throw new Error('Transfer finished with no files');
  const main = files.find((f) => /\.(mp4|mkv|webm|avi|mov|m4v)$/i.test(f.path)) || files[0];
  return { path: main.path, bytes: files.reduce((sum, f) => sum + f.bytes, 0), files };
}
