import { open, readFile } from 'node:fs/promises';

function boxes(bytes) {
  const items = [];
  for (let offset = 0; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    if (length < 8 || offset + length > bytes.length) throw new Error('Unexpected fixture box');
    items.push({ type, data: bytes.subarray(offset, offset + length) });
    offset += length;
  }
  return items;
}

function box(type, body) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(body.length + 8);
  header.write(type, 4);
  return Buffer.concat([header, body]);
}

function shiftOffsets(atom, shift) {
  if (atom.type === 'stco') {
    const count = atom.data.readUInt32BE(12);
    const payload = Buffer.alloc(8 + count * 8);
    atom.data.copy(payload, 0, 8, 16);
    for (let index = 0; index < count; index++) {
      const offset = atom.data.readUInt32BE(16 + index * 4);
      payload.writeBigUInt64BE(BigInt(offset + shift), 8 + index * 8);
    }
    return box('co64', payload);
  }
  if (['moov', 'trak', 'mdia', 'minf', 'stbl'].includes(atom.type)) {
    return box(atom.type, Buffer.concat(boxes(atom.data.subarray(8)).map(child => shiftOffsets(child, shift))));
  }
  return atom.data;
}

export async function makeSparseMp4(input, output, gap) {
  const [ftyp, ...rest] = boxes(await readFile(input));
  if (ftyp.type !== 'ftyp' || rest.at(-1).type !== 'moov') throw new Error('Expected a moov-last MP4 fixture');
  const free = Buffer.alloc(16);
  free.writeUInt32BE(1);
  free.write('free', 4);
  free.writeBigUInt64BE(BigInt(gap), 8);
  const file = await open(output, 'w');
  try {
    await file.write(ftyp.data, 0, ftyp.data.length, 0);
    await file.write(free, 0, free.length, ftyp.data.length);
    let position = ftyp.data.length + gap;
    for (const atom of rest) {
      const data = shiftOffsets(atom, gap);
      await file.write(data, 0, data.length, position);
      position += data.length;
    }
  } finally {
    await file.close();
  }
}
