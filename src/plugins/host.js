// Runs the plugins for one game panel. Plugins live in the main process: the game page stays sandboxed and untouched.
//
// A plugin module exports:
//   id, name           stable id (used in saved settings) and the label shown to the player
//   description        one or two sentences for the Plugins tab (groups are in ./catalog.js)
//   matches(url)       true for the pages it works on; it is started and stopped as the panel navigates
//   needs              { websocket: true } to get the page's WebSocket traffic, { page: true } to press page buttons
//                      (both go through the DevTools protocol, attached only while such a plugin runs)
//   defaults           its settings; the player's saved choices are merged over them
//   enabledByDefault   whether it runs before the player has switched it on or off (default true)
//   ui                 { toggle: 'Label' } for an on/off switch in the panel bar. The switch does not stop the plugin:
//                      it keeps watching (so it knows the game state when switched on) and reads ctx.active()
//                      before it acts. Off until the player switches it on.
//                      { panel: true } when src/ui/plugins/<id>.js draws a side panel from its status()
//   create(ctx)        returns an instance with any of:
//     onFrame(socketId, 'in' | 'out', bytes)   one binary WebSocket frame (needs.websocket)
//     onSocketClosed(socketId), onPageReload()
//     tick()            about once a second, for plugins that act on time passing
//     status()          plain data for the UI
//     action(name, args)
//     dispose()
//
// ctx: now(), settings(), active(), changed(), log(msg), sendInput(event) (Electron input event, delivered to the page),
//      clickElement(selector) (needs.page) -> Promise of 'clicked' | 'missing' | 'disabled' | 'failed'
//      ('disabled' = the disabled attribute or aria-disabled="true"; hidden elements are still clicked),
//      checkElement(selector) (needs.page) -> Promise of 'present' | 'missing' | 'disabled' | 'failed', without clicking,
//      typeInto(selector, text) (needs.page) -> Promise of 'typed' | 'missing' | 'disabled' | 'failed': replaces an input's
//      text and fires the 'input' and 'change' events the page listens for, as typing would.
const BINARY_OPCODE = 2;
const PROTOCOL_VERSION = '1.3';

// Runs in the page: finds the first match for the selector, also inside shadow roots and same-origin frames,
// and, unless it is disabled, clicks it ('click'), types into it ('type') or only reports it ('check'). A button in a closed window still runs its handler when clicked from code,
// so hidden is fine. It only reads the page and clicks; it leaves nothing behind.
function pageScript(selector, action, text = '') {
  return `(() => {
    const selector = ${JSON.stringify(selector)};
    const action = ${JSON.stringify(action)};
    const text = ${JSON.stringify(String(text))};
    const seen = new Set();
    function find(root) {
      if (!root || seen.has(root)) return null;
      seen.add(root);
      const direct = root.querySelector(selector);
      if (direct) return direct;
      for (const node of root.querySelectorAll('*')) {
        if (node.shadowRoot) {
          const inner = find(node.shadowRoot);
          if (inner) return inner;
        }
        if (node.tagName === 'IFRAME') {
          try {
            const inner = find(node.contentDocument);
            if (inner) return inner;
          } catch (e) {}
        }
      }
      return null;
    }
    const el = find(document);
    if (!el) return 'missing';
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return 'disabled';
    if (action === 'check') return 'present';
    if (action === 'type') {
      if (!('value' in el)) return 'failed';
      el.focus();
      // The native setter, so frameworks that track the value see the change.
      const proto = el instanceof el.ownerDocument.defaultView.HTMLTextAreaElement ? 'HTMLTextAreaElement' : 'HTMLInputElement';
      const setter = Object.getOwnPropertyDescriptor(el.ownerDocument.defaultView[proto].prototype, 'value');
      if (setter && setter.set) setter.set.call(el, text);
      else el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return 'typed';
    }
    el.click();
    return 'clicked';
  })()`;
}

function fromBase64(b64) {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

// Calls a plugin method, keeping a broken plugin from taking down the panel or the other plugins.
function safely(log, plugin, what, fn) {
  try {
    return fn();
  } catch (error) {
    log(`${plugin.id}: ${what} failed: ${error && error.message ? error.message : error}`);
    return undefined;
  }
}

/**
 * @param {object} o
 * @param {Electron.WebContents} o.contents   the game panel (only its debugger, sendInputEvent, getURL and events are used)
 * @param {object[]} o.plugins                 plugin modules
 * @param {(pluginId) => {enabled?: boolean, settings?: object}} o.options  the player's saved choices for this account
 * @param {() => void} o.onChange              something a plugin reports has changed
 * @param {(msg: string) => void} [o.log]
 * @param {() => number} [o.now]
 */
function createPluginHost({ contents, plugins, options, onChange, log = () => {}, now = Date.now }) {
  const running = new Map(); // plugin id -> { plugin, instance }
  let url = '';
  let attached = false;
  let networkOn = false; // Network.enable was sent since the last attach
  let disposed = false;

  const isEnabled = (plugin) => {
    const saved = options(plugin.id) || {};
    return typeof saved.enabled === 'boolean' ? saved.enabled : plugin.enabledByDefault !== false;
  };

  const isActive = (plugin) => (options(plugin.id) || {}).active === true;
  const settingsOf = (plugin) => ({ ...(plugin.defaults || {}), ...((options(plugin.id) || {}).settings || {}) });

  function makeContext(plugin) {
    return {
      now,
      settings: () => settingsOf(plugin),
      active: () => isActive(plugin),
      changed: () => onChange(),
      log: (msg) => log(`${plugin.id}: ${msg}`),
      sendInput: (event) => {
        if (disposed || contents.isDestroyed()) return false;
        contents.sendInputEvent(event);
        return true;
      },
      clickElement: (selector) => inPage(plugin, selector, 'click'),
      checkElement: (selector) => inPage(plugin, selector, 'check'),
      typeInto: (selector, text) => (typeof text === 'string' ? inPage(plugin, selector, 'type', text) : Promise.resolve('failed')),
    };
  }

  const PAGE_RESULTS = { click: 'clicked', check: 'present', type: 'typed' };

  async function inPage(plugin, selector, action, text) {
    if (!(plugin.needs && plugin.needs.page) || typeof selector !== 'string' || disposed || !attached) return 'failed';
    try {
      const expression = pageScript(selector, action, text);
      const reply = await contents.debugger.sendCommand('Runtime.evaluate', { expression, returnByValue: true });
      const value = reply && reply.result && reply.result.value;
      return [PAGE_RESULTS[action], 'missing', 'disabled'].includes(value) ? value : 'failed';
    } catch {
      return 'failed';
    }
  }

  function each(method, ...args) {
    for (const { plugin, instance } of running.values()) {
      if (typeof instance[method] === 'function') safely(log, plugin, method, () => instance[method](...args));
    }
  }

  // ---- WebSocket traffic through the DevTools protocol ----------------------------------------------------------
  const wantsDebugger = () => [...running.values()].some(({ plugin }) => plugin.needs && (plugin.needs.websocket || plugin.needs.page));
  const wantsSockets = () => [...running.values()].some(({ plugin }) => plugin.needs && plugin.needs.websocket);

  function onDebuggerMessage(_event, method, params) {
    if (method === 'Network.webSocketFrameReceived' || method === 'Network.webSocketFrameSent') {
      const frame = params && params.response;
      if (!frame || frame.opcode !== BINARY_OPCODE || typeof frame.payloadData !== 'string') return;
      const bytes = fromBase64(frame.payloadData);
      each('onFrame', params.requestId, method === 'Network.webSocketFrameReceived' ? 'in' : 'out', bytes);
    } else if (method === 'Network.webSocketClosed') {
      each('onSocketClosed', params.requestId);
    }
  }

  function onDebuggerDetach(_event, reason) {
    attached = false;
    networkOn = false;
    log(`debugger detached (${reason})`);
  }

  function attach() {
    if (attached || disposed) return;
    const dbg = contents.debugger;
    try {
      if (!dbg.isAttached()) dbg.attach(PROTOCOL_VERSION);
    } catch (error) {
      log(`could not watch the page traffic: ${error.message}`);
      return;
    }
    attached = true;
    networkOn = false;
  }

  // Only WebSocket frames are read; keep the protocol from buffering every page download.
  function watchSockets() {
    if (!attached || networkOn) return;
    networkOn = true;
    contents.debugger.sendCommand('Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }).catch((error) => {
      networkOn = false;
      log(`could not watch the page traffic: ${error.message}`);
    });
  }

  function detach() {
    if (!attached) return;
    attached = false;
    networkOn = false;
    try {
      contents.debugger.detach();
    } catch {
      // Already gone with the page.
    }
  }

  // ---- starting and stopping plugins ----------------------------------------------------------------------------
  function start(plugin) {
    const instance = safely(log, plugin, 'create', () => plugin.create(makeContext(plugin)));
    if (instance) running.set(plugin.id, { plugin, instance });
  }

  function stop(id) {
    const entry = running.get(id);
    if (!entry) return;
    running.delete(id);
    if (typeof entry.instance.dispose === 'function') safely(log, entry.plugin, 'dispose', () => entry.instance.dispose());
  }

  // Brings the running set in line with the current page and the player's choices.
  function refresh() {
    if (disposed) return;
    for (const plugin of plugins) {
      const should = Boolean(url) && safely(log, plugin, 'matches', () => plugin.matches(url)) === true && isEnabled(plugin);
      if (should && !running.has(plugin.id)) start(plugin);
      else if (!should && running.has(plugin.id)) stop(plugin.id);
    }
    if (wantsDebugger()) {
      attach();
      if (wantsSockets()) watchSockets();
    } else detach();
    onChange();
  }

  function onNavigate(_event, newUrl) {
    url = newUrl;
    each('onPageReload');
    refresh();
  }

  contents.debugger.on('message', onDebuggerMessage);
  contents.debugger.on('detach', onDebuggerDetach);
  contents.on('did-navigate', onNavigate);

  return {
    refresh,

    tick() {
      if (!disposed) each('tick');
    },

    /** What the panel bar and side panel draw: every plugin for the current page, running or switched off. */
    snapshot() {
      const out = [];
      for (const plugin of plugins) {
        if (!url || safely(log, plugin, 'matches', () => plugin.matches(url)) !== true) continue;
        const entry = running.get(plugin.id);
        const status = entry && typeof entry.instance.status === 'function' ? safely(log, plugin, 'status', () => entry.instance.status()) : null;
        out.push({ id: plugin.id, name: plugin.name, ui: plugin.ui || {}, enabled: isEnabled(plugin), active: isActive(plugin), running: Boolean(entry), status: status ?? null });
      }
      return out;
    },

    action(pluginId, name, args) {
      const entry = running.get(pluginId);
      if (!entry || typeof entry.instance.action !== 'function') return false;
      safely(log, entry.plugin, 'action', () => entry.instance.action(name, args));
      onChange();
      return true;
    },

    dispose() {
      if (disposed) return;
      for (const id of [...running.keys()]) stop(id);
      detach();
      disposed = true;
      contents.debugger.removeListener('message', onDebuggerMessage);
      contents.debugger.removeListener('detach', onDebuggerDetach);
      contents.removeListener('did-navigate', onNavigate);
    },
  };
}

module.exports = { createPluginHost };
