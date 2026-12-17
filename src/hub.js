// One SpaceHub Durable Object per space: every open phone in the space holds a WebSocket here, and the worker
// pokes it after each write so the others pull changes within a second. It stores nothing.
// Uses the hibernation API, so idle sockets cost nothing.

export class SpaceHub {
  constructor(state) { this.state = state; }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade') === 'websocket') {
      const pair = new WebSocketPair();
      // The worker has already checked the device token; it passes who this is in a header.
      const who = { account: request.headers.get('x-account') || '', person: request.headers.get('x-person') || '' };
      this.state.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment(who);
      return new Response(null, { status: 101, webSocket: pair[0], headers: { 'Sec-WebSocket-Protocol': 'heartmap' } });
    }
    if (url.pathname === '/poke' && request.method === 'POST') {
      const msg = await request.json();
      const text = JSON.stringify(msg);
      let sent = 0;
      for (const ws of this.state.getWebSockets()) {
        const who = ws.deserializeAttachment() || {};
        if (msg.except && who.account === msg.except) continue;
        if (msg.only && who.account !== msg.only) continue;
        try { ws.send(text); sent++; } catch { /* closed */ }
      }
      return Response.json({ sent });
    }
    return new Response('not found', { status: 404 });
  }

  webSocketMessage(ws, message) {
    if (message === 'ping') try { ws.send('pong'); } catch { /* closed */ }
  }

  webSocketClose(ws, code) { try { ws.close(code === 1005 ? 1000 : code, 'bye'); } catch { /* already closed */ } }
}
