"use strict";

// ZIP's STORE method keeps original Markdown bytes and works without browser libraries.
function cdrZip(records, guide) {
  const max32 = 0xffffffff;
  const encoder = new TextEncoder();
  const table = Uint32Array.from({length: 256}, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
    return value;
  });
  function crc32(data) {
    let crc = max32;
    for (const byte of data) crc = (crc >>> 8) ^ table[(crc ^ byte) & 255];
    return (crc ^ max32) >>> 0;
  }
  function header(size, signature) {
    const buffer = new DataView(new ArrayBuffer(size));
    buffer.setUint32(0, signature, true);
    return buffer;
  }

  const files = [], directory = [];
  let offset = 0, directorySize = 0;
  function add(filename, data) {
    const name = encoder.encode(filename);
    if (data.length > max32 || offset + 30 + name.length + data.length > max32) {
      throw new Error("ZIPのサイズ上限を超えました。期間などで絞り込んでください。");
    }
    const crc = crc32(data);
    const date = 0x21; // ZIP's minimum representable date (1980-01-01).
    const local = header(30, 0x04034b50);
    local.setUint16(4, 20, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    files.push(local.buffer, name, data);

    const entry = header(46, 0x02014b50);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(14, date, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    directory.push(entry.buffer, name);
    offset += 30 + name.length + data.length;
    directorySize += 46 + name.length;
  }

  const count = records.length + 1;
  if (count >= 0xffff) throw new Error("一度に保存できる件数を超えました。絞り込んでください。");
  add("README.md", encoder.encode(guide));
  for (const record of records) {
    if (!/^cdr-[a-f0-9]{32}$/.test(record.id)) throw new Error("CDR IDの形式が正しくありません。");
    add("decisions/" + record.id + ".md", Uint8Array.from(atob(record.original), char => char.charCodeAt(0)));
  }
  if (offset + directorySize + 22 > max32) throw new Error("ZIPのサイズ上限を超えました。");
  const end = header(22, 0x06054b50);
  end.setUint16(8, count, true);
  end.setUint16(10, count, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...files, ...directory, end.buffer], {type: "application/zip"});
}

function downloadCdrZip(records, guide, day) {
  const url = URL.createObjectURL(cdrZip(records, guide));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `fieldbook-cdr-${day}.zip`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
