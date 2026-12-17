// Demo "photos" for store screenshots: flat illustrated scenes drawn on a canvas, so the listing never shows a real
// person or a stock photo. Runs in the browser: scene(name, w, h) returns a JPEG data URL.
/* eslint-env browser */
function scene(name, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  let seed = [...name].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) >>> 0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const sky = (stops) => { const l = g.createLinearGradient(0, 0, 0, h); stops.forEach((s, i) => l.addColorStop(i / (stops.length - 1), s)); g.fillStyle = l; g.fillRect(0, 0, w, h); };
  const disc = (x, y, r, col) => { g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); };
  const ridge = (base, amp, col, n = 7) => {
    g.fillStyle = col; g.beginPath(); g.moveTo(0, h);
    for (let i = 0; i <= n; i++) g.lineTo((i / n) * w, base - (i % 2 ? amp * (0.6 + rnd() * 0.5) : amp * rnd() * 0.3));
    g.lineTo(w, h); g.closePath(); g.fill();
  };
  const hills = (base, amp, col) => {
    g.fillStyle = col; g.beginPath(); g.moveTo(0, h); g.lineTo(0, base);
    for (let x = 0; x <= w; x += w / 40) g.lineTo(x, base - Math.sin(x / w * Math.PI * 2 + rnd() * 0.2 + base) * amp);
    g.lineTo(w, h); g.closePath(); g.fill();
  };
  const glow = (x, y, r, col) => { const rg = g.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, col); rg.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = rg; g.fillRect(0, 0, w, h); };
  switch (name) {
    case 'sunset-lake': {
      sky(['#3A2E6B', '#C4577A', '#F6A36B', '#FFD9A0']);
      glow(w * 0.5, h * 0.6, w * 0.5, 'rgba(255,220,160,0.7)');
      disc(w * 0.5, h * 0.6, w * 0.08, '#FFE9C4');
      ridge(h * 0.62, h * 0.18, '#6B3F6E'); ridge(h * 0.66, h * 0.1, '#4A2F55', 9);
      g.fillStyle = '#2E2547'; g.fillRect(0, h * 0.68, w, h);
      for (let i = 0; i < 28; i++) { g.fillStyle = `rgba(255,214,170,${0.15 + rnd() * 0.4})`; const y = h * (0.7 + rnd() * 0.25); const ww = w * (0.05 + rnd() * 0.15) * (1 - (y / h - 0.7)); g.fillRect(w * 0.5 - ww / 2, y, ww, 3 + rnd() * 4); }
      break;
    }
    case 'mountains': {
      sky(['#8EC5E8', '#CFE6F2', '#F4EFE6']);
      disc(w * 0.78, h * 0.2, w * 0.05, '#FFF6DA');
      ridge(h * 0.55, h * 0.35, '#9AA9C4'); ridge(h * 0.62, h * 0.25, '#6F81A3', 9);
      hills(h * 0.78, h * 0.03, '#5E8C6A'); hills(h * 0.86, h * 0.025, '#477357');
      for (let i = 0; i < 40; i++) { const x = rnd() * w, y = h * (0.8 + rnd() * 0.18), s = h * (0.03 + rnd() * 0.03); g.fillStyle = '#2F5640'; g.beginPath(); g.moveTo(x, y - s * 2); g.lineTo(x - s * 0.6, y); g.lineTo(x + s * 0.6, y); g.fill(); }
      break;
    }
    case 'city-night': {
      sky(['#151A3B', '#2C2F63', '#6A4C8C']);
      for (let i = 0; i < 80; i++) disc(rnd() * w, rnd() * h * 0.5, 1 + rnd() * 2, `rgba(255,255,255,${0.3 + rnd() * 0.6})`);
      disc(w * 0.2, h * 0.18, w * 0.045, '#FFF3D6');
      let x = 0;
      while (x < w) { const bw = w * (0.05 + rnd() * 0.08), bh = h * (0.2 + rnd() * 0.4); g.fillStyle = rnd() > 0.5 ? '#232447' : '#1B1C3A'; g.fillRect(x, h - bh, bw, bh);
        for (let wy = h - bh + 12; wy < h - 10; wy += 22) for (let wx = x + 8; wx < x + bw - 10; wx += 18) if (rnd() > 0.45) { g.fillStyle = rnd() > 0.3 ? '#FFD58A' : '#F59AB0'; g.fillRect(wx, wy, 8, 11); }
        x += bw + 4; }
      break;
    }
    case 'ramen': {
      sky(['#F6E2CF', '#EBC9AA']);
      g.fillStyle = '#B98A62'; g.fillRect(0, h * 0.75, w, h);
      disc(w * 0.5, h * 0.52, w * 0.36, '#3A2E39'); disc(w * 0.5, h * 0.5, w * 0.33, '#E9B872'); disc(w * 0.5, h * 0.5, w * 0.29, '#D88E4A');
      g.strokeStyle = '#F7DFA4'; g.lineWidth = w * 0.012;
      for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(w * 0.3, h * (0.42 + i * 0.02)); g.bezierCurveTo(w * 0.42, h * (0.36 + i * 0.03), w * 0.55, h * (0.6 - i * 0.02), w * 0.7, h * (0.45 + i * 0.015)); g.stroke(); }
      disc(w * 0.62, h * 0.4, w * 0.06, '#FFFFFF'); disc(w * 0.62, h * 0.4, w * 0.035, '#F5B731');
      disc(w * 0.38, h * 0.58, w * 0.06, '#FFFFFF'); disc(w * 0.38, h * 0.58, w * 0.035, '#F5B731');
      for (let i = 0; i < 14; i++) disc(w * (0.4 + rnd() * 0.2), h * (0.42 + rnd() * 0.15), w * 0.012, '#5FA35A');
      g.fillStyle = '#7A4E2D'; g.save(); g.translate(w * 0.7, h * 0.2); g.rotate(0.5); g.fillRect(0, 0, w * 0.03, h * 0.5); g.fillRect(w * 0.05, 0, w * 0.03, h * 0.5); g.restore();
      break;
    }
    case 'coffee': {
      sky(['#E7D7C5', '#D2B79A']);
      g.fillStyle = '#9C6B4A'; g.fillRect(0, h * 0.62, w, h);
      for (const [cx, tint] of [[0.33, '#F3E6D8'], [0.67, '#E0607E']]) {
        disc(w * cx, h * 0.62, w * 0.2, 'rgba(0,0,0,0.12)'); disc(w * cx, h * 0.6, w * 0.19, '#FBF6F0');
        disc(w * cx, h * 0.58, w * 0.13, tint); disc(w * cx, h * 0.58, w * 0.11, '#6B3E26');
        g.fillStyle = '#F1DCC4'; g.beginPath(); const hx = w * cx, hy = h * 0.58, s = w * 0.05;
        g.moveTo(hx, hy + s * 0.9); g.bezierCurveTo(hx - s * 1.6, hy - s * 0.2, hx - s * 0.6, hy - s * 1.3, hx, hy - s * 0.4); g.bezierCurveTo(hx + s * 0.6, hy - s * 1.3, hx + s * 1.6, hy - s * 0.2, hx, hy + s * 0.9); g.fill();
      }
      break;
    }
    case 'beach': {
      sky(['#7CC6E8', '#BFE6F3', '#FFF3DE']);
      disc(w * 0.8, h * 0.18, w * 0.06, '#FFF1B8');
      g.fillStyle = '#3E9DBD'; g.fillRect(0, h * 0.48, w, h * 0.2);
      g.fillStyle = '#5FB8CF'; for (let i = 0; i < 12; i++) g.fillRect(rnd() * w, h * (0.5 + rnd() * 0.15), w * 0.1, 3);
      g.fillStyle = '#F2DDB5'; g.beginPath(); g.moveTo(0, h * 0.68); g.quadraticCurveTo(w * 0.5, h * 0.6, w, h * 0.7); g.lineTo(w, h); g.lineTo(0, h); g.fill();
      g.fillStyle = '#7A5A3A'; g.fillRect(w * 0.3, h * 0.45, w * 0.008, h * 0.35);
      g.fillStyle = '#E0607E'; g.beginPath(); g.moveTo(w * 0.15, h * 0.48); g.quadraticCurveTo(w * 0.3, h * 0.3, w * 0.46, h * 0.48); g.fill();
      g.fillStyle = '#FFF7F4'; g.beginPath(); g.moveTo(w * 0.25, h * 0.46); g.quadraticCurveTo(w * 0.3, h * 0.33, w * 0.36, h * 0.46); g.fill();
      g.fillStyle = '#F6A36B'; g.fillRect(w * 0.55, h * 0.78, w * 0.22, h * 0.05);
      break;
    }
    case 'skating': {
      sky(['#2A3566', '#4B5C9A', '#9FB4DA']);
      for (let i = 0; i < 70; i++) disc(rnd() * w, rnd() * h * 0.7, 2 + rnd() * 3, 'rgba(255,255,255,0.8)');
      g.fillStyle = '#DCEAF6'; g.beginPath(); g.ellipse(w * 0.5, h * 0.8, w * 0.6, h * 0.22, 0, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(120,150,200,0.5)'; g.lineWidth = 3; for (let i = 0; i < 8; i++) { g.beginPath(); g.ellipse(w * 0.5, h * 0.8, w * (0.1 + i * 0.05), h * (0.03 + i * 0.02), 0, 0, Math.PI * 2); g.stroke(); }
      for (let i = 0; i < 9; i++) { const x = w * (0.05 + i * 0.115); g.fillStyle = '#3A2E39'; g.fillRect(x, h * 0.35, 6, h * 0.25); const col = ['#FFD58A', '#F59AB0', '#A8E0D2'][i % 3]; glow(x + 3, h * 0.33, w * 0.05, col + 'AA'); disc(x + 3, h * 0.33, 10, col); }
      g.strokeStyle = '#FFD58A'; g.lineWidth = 2; g.beginPath(); for (let x = 0; x <= w; x += 10) g.lineTo(x, h * 0.36 + Math.sin(x / 60) * 14); g.stroke();
      break;
    }
    case 'flowers': {
      sky(['#FDEFF2', '#F7D6DF']);
      g.fillStyle = '#7FB37A'; g.fillRect(0, h * 0.7, w, h);
      for (let i = 0; i < 26; i++) { const x = rnd() * w, y = h * (0.25 + rnd() * 0.55), r = w * (0.025 + rnd() * 0.03); g.strokeStyle = '#4E8A55'; g.lineWidth = 5; g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd() * 20 - 10, h); g.stroke();
        const col = ['#E0607E', '#F6A36B', '#8E7CE0', '#FFFFFF', '#F5B731'][i % 5];
        for (let p = 0; p < 6; p++) disc(x + Math.cos(p) * r, y + Math.sin(p) * r, r * 0.75, col); disc(x, y, r * 0.55, '#FFE7A3'); }
      break;
    }
    case 'desert': {
      sky(['#F7B27A', '#F6D3A0', '#FCEBD2']);
      disc(w * 0.3, h * 0.3, w * 0.07, '#FFF0D0');
      ridge(h * 0.6, h * 0.12, '#C9805A', 5); hills(h * 0.72, h * 0.03, '#D9A06B'); hills(h * 0.84, h * 0.02, '#C88956');
      g.fillStyle = '#4F7A4E'; const cx = w * 0.7, cy = h * 0.9; g.fillRect(cx - 18, cy - h * 0.35, 36, h * 0.35); g.fillRect(cx - 80, cy - h * 0.22, 30, h * 0.1); g.fillRect(cx - 80, cy - h * 0.14, 70, 26); g.fillRect(cx + 50, cy - h * 0.27, 30, h * 0.12); g.fillRect(cx + 10, cy - h * 0.17, 70, 26);
      break;
    }
    case 'picnic': {
      sky(['#A9D8F0', '#E6F4EA']);
      hills(h * 0.55, h * 0.04, '#9CCB86'); hills(h * 0.65, h * 0.03, '#86BB73');
      g.save(); g.translate(w * 0.5, h * 0.78); g.transform(1, 0, -0.5, 0.45, 0, 0);
      for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) { g.fillStyle = (i + j) % 2 ? '#E0607E' : '#FFF7F4'; g.fillRect(-w * 0.3 + i * w * 0.1, -h * 0.25 + j * h * 0.08, w * 0.1, h * 0.08); }
      g.restore();
      g.fillStyle = '#B4805A'; g.fillRect(w * 0.42, h * 0.66, w * 0.16, h * 0.09); g.strokeStyle = '#8A5E3E'; g.lineWidth = 8; g.beginPath(); g.arc(w * 0.5, h * 0.66, w * 0.06, Math.PI, 0); g.stroke();
      disc(w * 0.68, h * 0.78, w * 0.03, '#E2403A'); disc(w * 0.72, h * 0.8, w * 0.03, '#E2403A');
      break;
    }
    default: sky(['#FFF7F4', '#E0607E']);
  }
  return c.toDataURL('image/jpeg', 0.86);
}
