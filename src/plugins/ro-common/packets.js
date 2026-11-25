// Byte readers and the frame -> packet reassembly for the Ragnarok packet stream.
// Everything is little-endian. Reads past the end of a buffer yield 0 instead of
// throwing, so a short or garbled packet decodes to harmless values.

const u16 = (b, at) => (b[at] | (b[at + 1] << 8)) & 0xffff;
const u32 = (b, at) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
const i32 = (b, at) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24);
const i16 = (b, at) => (u16(b, at) << 16) >> 16;

// NUL-terminated string inside a fixed-size field.
function text(b, start, len) {
  let out = '';
  for (let i = start; i < start + len && i < b.length && b[i] !== 0; i++) out += String.fromCharCode(b[i]);
  return out;
}

// Reassembles packets from arbitrary WebSocket frames: a frame may hold several packets
// or part of one. Use one instance per socket and direction.
//   lengths    { [id]: length } from packet-lengths.json; -1 = variable (u16 length @2)
//   onPacket   (id, bytes) for every complete packet; bytes is only valid during the call
//   onDesync   (id) when an unknown id or a bad length makes us drop the buffer
class PacketStream {
  constructor(lengths, onPacket, onDesync) {
    this.lengths = lengths || {};
    this.onPacket = onPacket;
    this.onDesync = onDesync;
    this.pending = new Uint8Array(0);
    this.skip = 0; // raw bytes to discard before the next packet (CH_ENTER quirk)
  }

  push(chunk) {
    let buf = chunk;
    if (this.pending.length) {
      buf = new Uint8Array(this.pending.length + chunk.length);
      buf.set(this.pending, 0);
      buf.set(chunk, this.pending.length);
    }
    if (this.skip) {
      const n = Math.min(this.skip, buf.length);
      this.skip -= n;
      buf = buf.subarray(n);
    }
    let pos = 0;
    while (buf.length - pos >= 2) {
      const id = u16(buf, pos);
      let len = this.lengths[id];
      if (len < 0) {
        if (buf.length - pos < 4) break;
        len = u16(buf, pos + 2);
        if (len < 4) len = undefined;
      }
      if (!Number.isInteger(len) || len < 2) {
        // Unknown id or impossible length: like the client, give up on the rest of the buffer.
        this.desync(id);
        pos = buf.length;
        break;
      }
      if (buf.length - pos < len) break;
      const p = buf.subarray(pos, pos + len);
      pos += len;
      // A failing handler must not stop the packets after it.
      try {
        this.onPacket(id, p);
      } catch {}
    }
    this.pending = buf.slice(pos);
  }

  desync(id) {
    try {
      this.onDesync?.(id);
    } catch {}
  }

  reset() {
    this.pending = new Uint8Array(0);
    this.skip = 0;
  }
}

module.exports = { u16, u32, i16, i32, text, PacketStream };
