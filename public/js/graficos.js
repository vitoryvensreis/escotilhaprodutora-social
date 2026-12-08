// Gráficos da página de métricas. Desenha SVG no tamanho real do cartão (refaz ao redimensionar).
// Os dados vêm no atributo data-grafico; textos entram sempre por textContent.
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const fmt = new Intl.NumberFormat('pt-BR');
  const fmtCurto = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
  const num = (v) => (v === null || v === undefined ? '—' : fmt.format(Math.round(v)));
  const eixoNum = (v) => (Math.abs(v) >= 10000 ? fmtCurto.format(v) : fmt.format(v));

  function el(nome, attrs, pai) {
    const n = document.createElementNS(NS, nome);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
    if (pai) pai.appendChild(n);
    return n;
  }
  function texto(pai, x, y, conteudo, classe, ancora) {
    const t = el('text', { x, y, class: classe || 'eixo', 'text-anchor': ancora || 'start' }, pai);
    t.textContent = conteudo;
    return t;
  }

  // Escala "redonda" para o eixo: 0 até um teto limpo, em 3 ou 4 passos.
  function passos(max) {
    if (max <= 0) return { teto: 1, linhas: [0, 1] };
    const bruto = max / 3;
    const mag = Math.pow(10, Math.floor(Math.log10(bruto)));
    const passo = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= bruto) || bruto;
    const teto = Math.ceil(max / passo) * passo;
    const linhas = [];
    for (let v = 0; v <= teto + 1e-9; v += passo) linhas.push(Math.round(v * 100) / 100);
    return { teto, linhas };
  }

  // Coluna com ponta arredondada (4px) e base reta.
  function caminhoColuna(x, y, w, h, raio, paraBaixo) {
    if (h <= 0) return '';
    const r = Math.min(raio, w / 2, h);
    if (paraBaixo) return `M${x},${y} h${w} v${h - r} a${r},${r} 0 0 1 ${-r},${r} h${-(w - 2 * r)} a${r},${r} 0 0 1 ${-r},${-r} z`;
    return `M${x},${y + h} v${-(h - r)} a${r},${r} 0 0 1 ${r},${-r} h${w - 2 * r} a${r},${r} 0 0 1 ${r},${r} v${h - r} z`;
  }

  // ---------- dica (tooltip) ----------
  let dica;
  function mostrarDica(ev, titulo, linhas) {
    if (!dica) { dica = document.createElement('div'); dica.className = 'dica'; dica.setAttribute('role', 'status'); document.body.appendChild(dica); }
    dica.replaceChildren();
    const s = document.createElement('strong'); s.textContent = titulo; dica.appendChild(s);
    for (const l of linhas) { const sp = document.createElement('span'); sp.textContent = l; dica.appendChild(sp); dica.appendChild(document.createElement('br')); }
    dica.hidden = false;
    const r = ev.target.getBoundingClientRect ? ev.target.getBoundingClientRect() : { left: ev.clientX, top: ev.clientY, width: 0 };
    const x = ev.clientX !== undefined && ev.type.startsWith('pointer') ? ev.clientX : r.left + r.width / 2;
    const y = ev.clientY !== undefined && ev.type.startsWith('pointer') ? ev.clientY : r.top;
    const largura = dica.offsetWidth;
    dica.style.left = `${Math.min(window.innerWidth - largura - 8, Math.max(8, x - largura / 2))}px`;
    dica.style.top = `${Math.max(8, y - dica.offsetHeight - 14)}px`;
  }
  function esconderDica() { if (dica) dica.hidden = true; }
  function ligarDica(alvo, titulo, linhas, marca) {
    alvo.setAttribute('tabindex', '0');
    alvo.setAttribute('aria-label', `${titulo}: ${linhas.join(', ')}`);
    const on = (ev) => { mostrarDica(ev, titulo, linhas); if (marca) marca.setAttribute('opacity', '0.8'); };
    const off = () => { esconderDica(); if (marca) marca.removeAttribute('opacity'); };
    alvo.addEventListener('pointermove', on);
    alvo.addEventListener('focus', on);
    alvo.addEventListener('pointerleave', off);
    alvo.addEventListener('blur', off);
  }

  function semDados(svg, w, h, msg) {
    texto(svg, w / 2, h / 2, msg || 'Sem dados neste período ainda.', 'vazio-grafico', 'middle');
  }

  // ---------- colunas por dia (uma série) ----------
  function colunas(box, g) {
    const w = box.clientWidth, h = g.altura || 220;
    const m = { t: 18, r: 8, b: 26, l: 44 };
    const svg = el('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': g.titulo || '' });
    const valores = g.dados.map((d) => d.valor);
    const max = Math.max(0, ...valores.filter((v) => v !== null));
    if (!valores.some((v) => v !== null)) { semDados(svg, w, h, g.vazio); return svg; }
    const { teto, linhas } = passos(max);
    const iw = w - m.l - m.r, ih = h - m.t - m.b;
    const y = (v) => m.t + ih - (v / teto) * ih;
    for (const v of linhas) {
      el('line', { x1: m.l, x2: w - m.r, y1: y(v), y2: y(v), class: v === 0 ? 'base' : 'linha-grade' }, svg);
      texto(svg, m.l - 8, y(v) + 4, eixoNum(v), 'eixo', 'end');
    }
    const banda = iw / g.dados.length;
    const larg = Math.max(2, Math.min(24, banda - 2));
    const cada = Math.ceil(g.dados.length / Math.max(2, Math.floor(iw / 64)));
    g.dados.forEach((d, i) => {
      const x = m.l + i * banda + (banda - larg) / 2;
      if (d.valor !== null && d.valor > 0) {
        const marca = el('path', { d: caminhoColuna(x, y(d.valor), larg, y(0) - y(d.valor), 4), class: `marca ${d.destaque ? 'serie-2' : 'serie-1'}` }, svg);
        const alvo = el('rect', { x: m.l + i * banda, y: m.t, width: banda, height: ih, class: 'alvo' }, svg);
        ligarDica(alvo, d.titulo || d.rotulo, [`${num(d.valor)} ${g.unidade || ''}`.trim()], marca);
      } else {
        const alvo = el('rect', { x: m.l + i * banda, y: m.t, width: banda, height: ih, class: 'alvo' }, svg);
        ligarDica(alvo, d.titulo || d.rotulo, [d.valor === null ? 'sem leitura' : '0']);
      }
      if (i % cada === 0 || i === g.dados.length - 1 && g.dados.length < 10) texto(svg, m.l + i * banda + banda / 2, h - 8, d.rotulo, 'eixo', 'middle');
      if (d.rotuloValor && d.valor) texto(svg, x + larg / 2, y(d.valor) - 6, num(d.valor), 'rotulo', 'middle');
    });
    return svg;
  }

  // ---------- linha (ex.: seguidores) ----------
  function linha(box, g) {
    const w = box.clientWidth, h = g.altura || 220;
    const m = { t: 22, r: 56, b: 26, l: 52 };
    const svg = el('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': g.titulo || '' });
    const pts = g.dados.map((d, i) => ({ ...d, i })).filter((d) => d.valor !== null);
    if (pts.length < 2) { semDados(svg, w, h, g.vazio || 'A linha aparece depois de 2 dias de leitura.'); return svg; }
    let min = Math.min(...pts.map((p) => p.valor)), max = Math.max(...pts.map((p) => p.valor));
    if (min === max) { min -= 1; max += 1; }
    const folga = (max - min) * 0.15;
    const lo = Math.max(0, Math.floor(min - folga)), hi = Math.ceil(max + folga);
    const iw = w - m.l - m.r, ih = h - m.t - m.b;
    const x = (i) => m.l + (g.dados.length === 1 ? iw / 2 : (i / (g.dados.length - 1)) * iw);
    const y = (v) => m.t + ih - ((v - lo) / (hi - lo)) * ih;
    for (const v of [lo, Math.round((lo + hi) / 2), hi]) {
      el('line', { x1: m.l, x2: w - m.r, y1: y(v), y2: y(v), class: 'linha-grade' }, svg);
      texto(svg, m.l - 8, y(v) + 4, eixoNum(v), 'eixo', 'end');
    }
    const d = pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.i)},${y(p.valor)}`).join(' ');
    el('path', { d: `${d} L${x(pts[pts.length - 1].i)},${m.t + ih} L${x(pts[0].i)},${m.t + ih} Z`, class: 'area-1' }, svg);
    el('path', { d, class: 'traco-1' }, svg);
    const ult = pts[pts.length - 1];
    el('circle', { cx: x(ult.i), cy: y(ult.valor), r: 5, class: 'ponto-fim' }, svg);
    texto(svg, x(ult.i) + 10, y(ult.valor) + 4, num(ult.valor), 'rotulo');
    const cada = Math.ceil(g.dados.length / Math.max(2, Math.floor(iw / 70)));
    g.dados.forEach((p, i) => { if (i % cada === 0) texto(svg, x(i), h - 8, p.rotulo, 'eixo', 'middle'); });
    // mira: acompanha o ponteiro e mostra o dia mais próximo
    const mira = el('line', { x1: 0, x2: 0, y1: m.t, y2: m.t + ih, class: 'mira' }, svg);
    const area = el('rect', { x: m.l, y: m.t, width: iw, height: ih, class: 'alvo', tabindex: 0, 'aria-label': `${g.titulo}: último valor ${num(ult.valor)}` }, svg);
    area.addEventListener('pointermove', (ev) => {
      const r = svg.getBoundingClientRect();
      const i = Math.max(0, Math.min(g.dados.length - 1, Math.round(((ev.clientX - r.left - m.l) / iw) * (g.dados.length - 1))));
      mira.setAttribute('x1', x(i)); mira.setAttribute('x2', x(i)); mira.setAttribute('opacity', '0.4');
      const p = g.dados[i];
      mostrarDica(ev, p.titulo || p.rotulo, [p.valor === null ? 'sem leitura' : `${num(p.valor)} ${g.unidade || ''}`.trim()]);
    });
    area.addEventListener('pointerleave', () => { mira.setAttribute('opacity', '0'); esconderDica(); });
    return svg;
  }

  // ---------- ganhos e perdas por dia ----------
  function divergente(box, g) {
    const w = box.clientWidth, h = g.altura || 220;
    const m = { t: 14, r: 8, b: 26, l: 40 };
    const svg = el('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': g.titulo || '' });
    const tem = g.dados.some((d) => d.cima !== null || d.baixo !== null);
    if (!tem) { semDados(svg, w, h, g.vazio); return svg; }
    const max = Math.max(1, ...g.dados.map((d) => Math.max(d.cima || 0, d.baixo || 0)));
    const { teto } = passos(max);
    const iw = w - m.l - m.r, ih = h - m.t - m.b;
    const zero = m.t + ih / 2;
    const esc = (v) => (v / teto) * (ih / 2);
    for (const v of [teto, 0, -teto]) {
      const yy = zero - esc(v);
      el('line', { x1: m.l, x2: w - m.r, y1: yy, y2: yy, class: v === 0 ? 'base' : 'linha-grade' }, svg);
      texto(svg, m.l - 8, yy + 4, v > 0 ? `+${eixoNum(v)}` : eixoNum(v), 'eixo', 'end');
    }
    const banda = iw / g.dados.length;
    const larg = Math.max(2, Math.min(24, banda - 2));
    const cada = Math.ceil(g.dados.length / Math.max(2, Math.floor(iw / 64)));
    g.dados.forEach((d, i) => {
      const x = m.l + i * banda + (banda - larg) / 2;
      if (d.cima) el('path', { d: caminhoColuna(x, zero - esc(d.cima) - 1, larg, esc(d.cima), 4, false), class: 'serie-1' }, svg);
      if (d.baixo) el('path', { d: caminhoColuna(x, zero + 1, larg, esc(d.baixo), 4, true), class: 'serie-2' }, svg);
      const alvo = el('rect', { x: m.l + i * banda, y: m.t, width: banda, height: ih, class: 'alvo' }, svg);
      ligarDica(alvo, d.titulo || d.rotulo, d.cima === null && d.baixo === null ? ['sem leitura'] : [`${num(d.cima || 0)} começaram a seguir`, `${num(d.baixo || 0)} deixaram de seguir`]);
      if (i % cada === 0) texto(svg, m.l + i * banda + banda / 2, h - 8, d.rotulo, 'eixo', 'middle');
    });
    return svg;
  }

  // ---------- barras horizontais (categorias) ----------
  function barras(box, g) {
    const w = box.clientWidth;
    const linhaH = 34;
    const maiorNome = Math.max(0, ...g.dados.map((d) => String(d.nome).length));
    const rotuloL = Math.min(w * 0.45, Math.max(70, maiorNome * 7.4 + 14));
    const h = Math.max(60, g.dados.length * linhaH + 8);
    const svg = el('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': g.titulo || '' });
    if (!g.dados.length) { semDados(svg, w, 60, g.vazio); svg.setAttribute('height', 60); return svg; }
    const max = Math.max(1, ...g.dados.map((d) => d.valor));
    const iw = w - rotuloL - 64;
    g.dados.forEach((d, i) => {
      const yy = 4 + i * linhaH;
      const comp = Math.max(2, (d.valor / max) * iw);
      texto(svg, 0, yy + 19, d.nome, 'rotulo-cat');
      const marca = el('path', { d: `M${rotuloL},${yy + 6} h${comp - 4} a4,4 0 0 1 4,4 v${12} a4,4 0 0 1 -4,4 h${-(comp - 4)} z`, class: 'serie-1' }, svg);
      texto(svg, rotuloL + comp + 8, yy + 19, g.porcento ? `${(d.valor * 100).toFixed(1).replace('.', ',')}%` : num(d.valor), 'rotulo');
      const alvo = el('rect', { x: 0, y: yy, width: w, height: linhaH, class: 'alvo' }, svg);
      ligarDica(alvo, d.nome, [d.dica || (g.porcento ? `${(d.valor * 100).toFixed(1).replace('.', ',')}%` : num(d.valor))], marca);
    });
    return svg;
  }

  // ---------- barra segmentada (um todo dividido em partes) ----------
  function segmentado(box, g) {
    const w = box.clientWidth, h = 28;
    const svg = el('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': g.titulo || '' });
    const total = g.dados.reduce((t, d) => t + d.valor, 0);
    if (!total) { svg.setAttribute('height', 40); svg.setAttribute('viewBox', `0 0 ${w} 40`); semDados(svg, w, 40, g.vazio); return svg; }
    let x = 0;
    g.dados.forEach((d, i) => {
      if (!d.valor) return;
      const larg = (d.valor / total) * w - (i < g.dados.length - 1 ? 2 : 0);
      const marca = el('rect', { x, y: 0, width: Math.max(1, larg), height: h, rx: 4, class: `serie-${i + 1}` }, svg);
      const pct = `${Math.round((d.valor / total) * 100)}%`;
      if (larg > 48) texto(svg, x + 10, 19, pct, 'rotulo rotulo-claro');
      const alvo = el('rect', { x, y: 0, width: Math.max(1, larg), height: h, class: 'alvo' }, svg);
      ligarDica(alvo, d.nome, [`${num(d.valor)} (${pct})`], marca);
      x += larg + 2;
    });
    return svg;
  }

  // ---------- minigráfico dos cartões ----------
  function spark(box, g) {
    const w = box.clientWidth || 150, h = 28;
    const svg = el('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' });
    const pts = g.dados.map((v, i) => ({ v, i })).filter((p) => p.v !== null);
    if (pts.length < 2) return svg;
    const min = Math.min(...pts.map((p) => p.v)), max = Math.max(...pts.map((p) => p.v));
    const x = (i) => 2 + (i / (g.dados.length - 1)) * (w - 8);
    const y = (v) => (max === min ? h / 2 : h - 3 - ((v - min) / (max - min)) * (h - 6));
    el('path', { d: pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.i)},${y(p.v)}`).join(' '), class: 'traco-1' }, svg);
    const u = pts[pts.length - 1];
    el('circle', { cx: x(u.i), cy: y(u.v), r: 3, class: 'ponto-fim' }, svg);
    return svg;
  }

  const TIPOS = { colunas, linha, divergente, barras, segmentado, spark };

  function desenhar(box) {
    let g;
    try { g = JSON.parse(box.dataset.grafico); } catch { return; }
    const fn = TIPOS[g.tipo];
    if (!fn) return;
    box.replaceChildren(fn(box, g));
  }

  function tudo() { document.querySelectorAll('[data-grafico]').forEach(desenhar); }
  let espera;
  window.addEventListener('resize', () => { clearTimeout(espera); espera = setTimeout(tudo, 120); });
  document.addEventListener('DOMContentLoaded', tudo);
  if (document.readyState !== 'loading') tudo();
})();
