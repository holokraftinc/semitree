/* eslint-disable */
/**
 * Supabase Realtime as far as private broadcast topics go, for mock-supabase.cjs: a WebSocket server that speaks the Phoenix
 * messages supabase-js and the Mac app send. Who may join a topic is decided by the real policies on realtime.messages, and
 * what is sent comes from realtime.send() in the database.
 */
const crypto = require("node:crypto");

/** One WebSocket frame (server to client frames are never masked). */
function frame(opcode, data) {
  const body = Buffer.from(data);
  const head = body.length < 126 ? Buffer.from([0x80 | opcode, body.length]) : body.length < 65536 ? Buffer.from([0x80 | opcode, 126, body.length >> 8, body.length & 255]) : null;
  if (!head) throw new Error("frame too long");
  return Buffer.concat([head, body]);
}

/** Calls `on(opcode, text)` for each complete frame. Test clients send short, unfragmented ones. */
function reader(on) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      let len = buf[1] & 127;
      let at = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        at = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        at = 10;
      }
      const masked = !!(buf[1] & 128);
      const end = at + (masked ? 4 : 0) + len;
      if (buf.length < end) return;
      const data = Buffer.from(buf.subarray(end - len, end));
      if (masked) for (let i = 0; i < len; i++) data[i] ^= buf[at + (i % 4)];
      const op = buf[0] & 15;
      buf = buf.subarray(end);
      on(op, data.toString());
    }
  };
}

function attach(server, pool, { claimsOf, asRole }) {
  const sockets = new Set();
  const joined = new Map(); // socket -> Map(topic -> join ref)
  let listening = null;

  /** Every row that realtime.send() writes, once it is committed. */
  const listen = () =>
    (listening ??= (async () => {
      const c = await pool.connect();
      await c.query(`create or replace function realtime.mock_notify() returns trigger language plpgsql security definer as $$
        begin perform pg_notify('mock_realtime', json_build_object('topic', new.topic, 'event', new.event, 'payload', new.payload)::text); return null; end $$`);
      await c.query("create or replace trigger mock_notify after insert on realtime.messages for each row execute function realtime.mock_notify()");
      c.on("notification", ({ payload }) => {
        const m = JSON.parse(payload);
        for (const [socket, topics] of joined) if (topics.has(`realtime:${m.topic}`)) socket.say(null, null, `realtime:${m.topic}`, "broadcast", { type: "broadcast", event: m.event, payload: m.payload });
      });
      c.on("error", () => {});
      await c.query("listen mock_realtime");
      server.on("close", () => c.release(true));
    })());

  server.on("upgrade", (req, socket) => {
    if (!req.url.startsWith("/realtime/v1/websocket")) return socket.destroy();
    const v2 = /vsn=2/.test(req.url);
    const accept = crypto.createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket);
    joined.set(socket, new Map());
    socket.say = (join_ref, ref, topic, event, payload) => socket.writable && socket.write(frame(1, JSON.stringify(v2 ? [join_ref, ref, topic, event, payload] : { join_ref, ref, topic, event, payload })));
    const gone = () => (sockets.delete(socket), joined.delete(socket));
    socket.on("close", gone).on("error", gone);
    socket.on(
      "data",
      reader(async (op, text) => {
        if (op === 8) return socket.end(frame(8, ""));
        if (op === 9) return socket.write(frame(10, text));
        if (op !== 1) return;
        const m = JSON.parse(text);
        const [join_ref, ref, topic, event, payload] = Array.isArray(m) ? m : [m.join_ref, m.ref, m.topic, m.event, m.payload];
        const answer = (status, response = {}) => socket.say(join_ref, ref, topic, "phx_reply", { status, response });
        if (event === "heartbeat") return answer("ok");
        if (event === "phx_leave") return joined.get(socket)?.delete(topic), answer("ok");
        if (event !== "phx_join") return;
        const claims = claimsOf({ headers: { authorization: `Bearer ${payload?.access_token ?? ""}` } });
        await listen();
        // As the service does: a row for this topic has to be readable by the caller.
        const name = topic.replace(/^realtime:/, "");
        const may =
          payload?.config?.private === true &&
          (await asRole(claims, async (c) => {
            await c.query("select set_config('realtime.topic', $1, true)", [name]);
            const own = await c.query("select coalesce(bool_or(pg_catalog.pg_get_expr(p.polqual, p.polrelid) is not null), false) as any from pg_policy p where p.polrelid = 'realtime.messages'::regclass");
            if (!own.rows[0].any) return false;
            await c.query("reset role");
            const id = crypto.randomUUID();
            // Written with triggers off, and undone again: only the policy is asked.
            await c.query("set local session_replication_role = replica");
            await c.query("insert into realtime.messages (id, topic, extension) values ($1, $2, 'broadcast')", [id, name]);
            await c.query(`set local role ${claims.role === "authenticated" ? "authenticated" : "anon"}`);
            const seen = (await c.query("select 1 from realtime.messages where id = $1", [id])).rowCount === 1;
            await c.query("reset role");
            await c.query("delete from realtime.messages where id = $1", [id]);
            return seen;
          }).catch(() => false));
        if (!may) return answer("error", { reason: "Unauthorized: You do not have permissions to read from this Channel topic" });
        joined.get(socket)?.set(topic, join_ref);
        answer("ok", { postgres_changes: [] });
      }),
    );
  });
  server.on("close", () => sockets.forEach((s) => s.destroy()));
  return { sockets };
}

module.exports = { attach };
