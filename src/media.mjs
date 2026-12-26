import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { resolve } from 'node:path';

export function available(name) {
  const flag = name === 'ffprobe' ? '-version' : '--version';
  return spawnSync(name, [flag], { timeout: 5000, stdio: 'ignore' }).status === 0;
}

export function inspect(input) {
  const path = resolve(input);
  const file = lstatSync(path);
  if (!file.isFile()) throw new Error('Inspect requires a regular file');
  let output;
  try {
    output = execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-show_entries',
        'format=duration,format_name:stream=codec_type,codec_name,width,height,channels,sample_rate,avg_frame_rate',
        '-of',
        'json',
        path,
      ],
      { timeout: 30000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } catch (e) {
    throw new Error(
      e.code === 'ENOENT' ? 'Install FFmpeg to use inspect' : 'Could not read media information',
    );
  }
  const { format, streams } = JSON.parse(output);
  return {
    path,
    bytes: file.size,
    duration: Number(format.duration) || null,
    format: format.format_name,
    streams,
  };
}
