// Turns the host's WebSocket frames into packets: one PacketStream per socket and direction,
// plus the character server's CH_ENTER quirk. Each plugin instance owns its own Sockets.

const { PacketStream } = require('./packets');

// Read-only table, regenerated with `node scripts/gen-ro-tables.mjs` after game updates.
const { lengths: LENGTHS } = require('./packet-lengths.json');
const CH_ENTER = 0x65;

function toBytes(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return null;
}

//   received(id, p)  a packet the server sent
//   sent(id, p)      a packet the client sent
//   desync(id)       an unknown packet id: the tables may be outdated
//   lengths          packet id -> length; defaults to packet-lengths.json
function createSockets({ received, sent, desync, lengths = LENGTHS }) {
  const sockets = new Map(); // socketId -> { inbound, outbound, gotData }

  function socketFor(socketId) {
    let s = sockets.get(socketId);
    if (s) return s;
    s = {
      gotData: false,
      inbound: new PacketStream(lengths, received, desync),
      outbound: new PacketStream(
        lengths,
        (id, p) => {
          // The character server answers CH_ENTER with 4 raw bytes (the account id) before its first packet.
          if (id === CH_ENTER && !s.gotData) s.inbound.skip = 4;
          sent(id, p);
        },
        desync,
      ),
    };
    sockets.set(socketId, s);
    return s;
  }

  return {
    // One binary frame; direction is 'in' (server -> client) or 'out'. Bad input is ignored.
    frame(socketId, direction, bytes) {
      const data = toBytes(bytes);
      if (!data || !data.length || (direction !== 'in' && direction !== 'out')) return;
      const s = socketFor(socketId);
      if (direction === 'out') s.outbound.push(data);
      else {
        s.inbound.push(data);
        s.gotData = true;
      }
    },
    close(socketId) {
      sockets.delete(socketId);
    },
    clear() {
      sockets.clear();
    },
  };
}

module.exports = { createSockets };
