// A small zip reader for imports: lists the files in a .zip and unpacks the ones asked for, with the browser's own
// DecompressionStream for deflate. Handles stored and deflated entries (what phones and computers make); not zip64.

const u16 = (v, o) => v.getUint16(o, true), u32 = (v, o) => v.getUint32(o, true);

/** { name -> () => Promise<Blob> } for every file in the zip (folders left out). */
export async function readZip(blob) {
  const tailLen = Math.min(blob.size, 66000);
  const tail = new DataView(await blob.slice(blob.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('That isn\'t a zip file.');
  const count = u16(tail, eocd + 10), cdSize = u32(tail, eocd + 12), cdOffset = u32(tail, eocd + 16);
  if (cdOffset === 0xffffffff || count === 0xffff) throw new Error('That zip is too big. Try one under 4 GB with fewer files.');
  const cd = new DataView(await blob.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  const out = new Map();
  for (let p = 0, n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (u32(cd, p) !== 0x02014b50) throw new Error('That zip looks damaged.');
    const method = u16(cd, p + 10), size = u32(cd, p + 20), nameLen = u16(cd, p + 28), extraLen = u16(cd, p + 30), commentLen = u16(cd, p + 32);
    const local = u32(cd, p + 42);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/') || name.startsWith('__MACOSX/') || /(^|\/)\._/.test(name)) continue;
    out.set(name, async () => {
      const head = new DataView(await blob.slice(local, local + 30).arrayBuffer());
      if (u32(head, 0) !== 0x04034b50) throw new Error('That zip looks damaged.');
      const start = local + 30 + u16(head, 26) + u16(head, 28);
      const raw = blob.slice(start, start + size);
      if (method === 0) return raw;
      if (method !== 8) throw new Error(`${name} is packed in a way Heartmap can't open.`);
      if (typeof DecompressionStream === 'undefined') throw new Error('This browser can\'t open zip files. Pick the JSON and the photos together instead.');
      return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    });
  }
  return out;
}
