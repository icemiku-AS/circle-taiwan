// The invitation to a room: its address, and the same address as a QR code.
import { qrMatrix, qrPath } from './qr.js';
import { externalUrl } from './touch.js';

let qrCache = { code: null, html: '' };

// Invites open in the phone's browser when tapped in LINE.
export function inviteUrl(code) {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', code);
  return externalUrl(url.href);
}

export function inviteQr(code) {
  if (qrCache.code !== code) {
    let html = '';
    try {
      const m = qrMatrix(inviteUrl(code));
      html =
        `<figure class="invite-qr"><svg viewBox="0 0 ${m.length + 8} ${m.length + 8}" role="img" aria-label="邀請連結 QR code"><path d="${qrPath(m)}"/></svg><figcaption>掃描直接加入</figcaption></figure>`;
    } catch {}
    qrCache = { code, html };
  }
  return qrCache.html;
}
