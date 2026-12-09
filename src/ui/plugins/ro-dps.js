// Side panel and bar summary for the DPS meter plugin (src/plugins/ro-dps). Draws status() data only; names go through textContent.
(() => {
  const expanded = new Set(); // member ids whose skill breakdown is open, per panel: `${accountKey}:${aid}`

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function short(n) {
    const v = Number(n) || 0;
    if (v >= 1e9) return `${(v / 1e9).toFixed(1)}b`;
    if (v >= 1e6) return `${(v / 1e6).toFixed(1)}m`;
    if (v >= 1e4) return `${(v / 1e3).toFixed(1)}k`;
    return String(Math.round(v));
  }

  const percent = (share) => `${Math.round((Number(share) || 0) * 100)}%`;

  function duration(sec) {
    const s = Math.floor(Number(sec) || 0);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (h) return `${h}h ${m}m`;
    return m ? `${m}m ${s % 60}s` : `${s}s`;
  }

  const partyDps = (status) => (status.combatSec >= 1 ? status.total / status.combatSec : 0);

  function summary(status) {
    if (!status) return 'DPS';
    const me = (status.members || []).find((m) => m.self);
    const mine = `DPS ${short(me ? me.dps : 0)}`;
    return status.inParty ? `${mine} · party ${short(partyDps(status))}` : mine;
  }

  function memberRow(accountKey, member, windowSec) {
    const key = `${accountKey}:${member.aid}`;
    const row = el('div', `dps-member${member.away ? ' away' : ''}${member.self ? ' self' : ''}`);
    // pointerdown, not click: the list is redrawn every second and a click can straddle two redraws.
    row.addEventListener('pointerdown', () => {
      if (expanded.has(key)) expanded.delete(key);
      else expanded.add(key);
      row.classList.toggle('open');
      row.querySelector('.dps-skills')?.toggleAttribute('hidden');
    });

    const head = el('div', 'dps-head');
    head.append(el('span', 'dps-name', member.self ? `${member.name} (you)` : member.name), el('span', 'dps-value', short(member.dps)));
    const meter = el('div', 'dps-meter');
    const fill = el('div', 'dps-fill');
    fill.style.width = percent(member.share);
    meter.append(fill);
    const detail = member.away ? member.away : `${percent(member.share)} · live ${short(member.live)}/${windowSec}s · ${short(member.total)} total`;
    row.append(head, meter, el('div', 'dps-detail', detail));

    const skills = el('div', 'dps-skills');
    if (!expanded.has(key)) skills.hidden = true;
    else row.classList.add('open');
    if (!member.skills.length) skills.append(el('div', 'dps-detail', 'No hits seen yet.'));
    for (const skill of member.skills) {
      const line = el('div', 'dps-skill');
      line.append(el('span', null, skill.name), el('span', null, `${short(skill.damage)} · ${percent(skill.share)} · ${skill.hits} hits`));
      skills.append(line);
    }
    row.append(skills);
    return row;
  }

  // The header (with Reset) is built once per container; only the list below it is redrawn.
  function render(status, container, act, accountKey) {
    if (!container.dataset.ready) {
      container.dataset.ready = '1';
      const top = el('div', 'dps-top');
      const title = el('div', 'dps-title');
      const reset = el('button', null, 'Reset');
      reset.type = 'button';
      reset.title = 'Clear the numbers and start counting again';
      reset.addEventListener('click', () => act('reset'));
      top.append(title, reset);
      const info = el('div', 'dps-info');
      const list = el('div', 'dps-list');
      const note = el('div', 'dps-note', 'Only hits near your character (about 14 cells) are seen. Grey rows may be incomplete.');
      container.append(top, info, list, note);
    }
    const [top, info, list] = container.children;
    if (!status) {
      top.firstChild.textContent = 'DPS meter';
      info.textContent = 'Waiting for the game…';
      list.replaceChildren();
      return;
    }
    top.firstChild.textContent = status.party ? status.party : 'No party';
    info.textContent = `Fighting ${duration(status.combatSec)} · party ${short(partyDps(status))} DPS · ${short(status.total)} total`;
    list.replaceChildren(...status.members.map((m) => memberRow(accountKey, m, status.windowSec)));
  }

  window.pluginViews = window.pluginViews || {};
  window.pluginViews['ro-dps'] = { summary, render };
})();
