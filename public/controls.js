// Small rules behind the rebuilt home and lobby forms, kept apart from app.js so they can be tested without a page.

// After a form is rebuilt, find the control that matches the one that had focus. A switch changes its data-value when
// pressed, so an exact match is tried first and then the same action and setting. A per-player control (data-player)
// only ever matches the same player, so a poll never moves the keyboard onto someone else's Remove button.
export function matchControl(controls, active) {
  const a = active.dataset || {};
  const same = el => active.id ? el.id === active.id : active.name ? el.name === active.name
    : el.dataset?.action === a.action && el.dataset?.settingKey === a.settingKey && el.dataset?.player === a.player;
  return controls.find(el => same(el) && el.dataset?.value === a.value) || controls.find(same) || null;
}

// Plain-text name for buttons and prompts. Players may share a nickname, so a shared one carries the same short id
// that the lobby shows beside it.
export function playerLabel(player, players) {
  const duplicate = players.some(p => p.id !== player.id && !p.left && p.name === player.name);
  return duplicate ? `${player.name} ${player.id.slice(0, 4)}` : player.name;
}

// For changes made faster than the room answers. The newest value counts at once (wanted), so a second pick builds on the first
// instead of on an answer still under way; one request runs at a time, and what was picked meanwhile goes out as one.
export function latestOnly(send, changed) {
  let wanted = null, turn = null;
  return {
    get wanted() { return wanted; },
    // Leaving the room: whatever is still under way no longer matters.
    reset() { wanted = turn = null; },
    async push(value) {
      wanted = value;
      changed();
      if (turn) return;
      const mine = turn = {};
      while (turn === mine && wanted) {
        const sent = wanted;
        const ok = await send(sent);
        if (turn === mine && (!ok || wanted === sent)) wanted = null;
      }
      if (turn === mine) {
        turn = null;
        changed();
      }
    }
  };
}

// The room belongs to its host: when they go, it closes for everyone. Nobody else is asked.
export function leavePrompt(state) {
  const others = state?.mode === 'multi' && state.hostId === state.you
    ? state.players.filter(p => p.id !== state.you && !p.left).length
    : 0;
  return others ? `你是房主，離開後房間會關閉，另外 ${others} 人也會退出。確定要離開嗎？` : '';
}

export const removePrompt = (player, players) => `確定要移除「${playerLabel(player, players)}」嗎？`;
