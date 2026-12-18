// A small zip writer for backups: files are stored as they are (photos are JPEG already, so deflate wouldn't shrink
// them). It hands back the zip as Blobs in order, so the app can write a big backup to disk a piece at a time.
// unzip.js reads what this writes, and so do Files, Finder and Windows. Not zip64: up to 4 GB and 65,535 files.

const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosTime(d) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** Starts a zip. add(name, Blob|string) returns the Blobs to append for that file; finish() returns the last one. */
export function zipWriter(when = new Date()) {
  const enc = new TextEncoder();
  const { time, date } = dosTime(when);
  const entries = [];
  let offset = 0;
  return {
    async add(name, data) {
      const bytes = typeof data === 'string' ? enc.encode(data) : new Uint8Array(await data.arrayBuffer());
      const nm = enc.encode(name), crc = crc32(bytes), size = bytes.length;
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true);
      h.setUint32(18, size, true); h.setUint32(22, size, true); h.setUint16(26, nm.length, true); h.setUint16(28, 0, true);
      entries.push({ nm, crc, size, offset });
      offset += 30 + nm.length + size;
      if (offset > 0xffffffff || entries.length > 0xffff) throw new Error('The backup is too big for one zip.');
      return [new Blob([h, nm, bytes])];
    },
    finish() {
      const parts = [];
      let cdSize = 0;
      for (const e of entries) {
        const c = new DataView(new ArrayBuffer(46));
        c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
        c.setUint16(10, 0, true); c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, e.crc, true);
        c.setUint32(20, e.size, true); c.setUint32(24, e.size, true); c.setUint16(28, e.nm.length, true);
        c.setUint32(42, e.offset, true);
        parts.push(c, e.nm);
        cdSize += 46 + e.nm.length;
      }
      const end = new DataView(new ArrayBuffer(22));
      end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
      end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
      parts.push(end);
      return new Blob(parts);
    },
  };
}
