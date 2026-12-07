// Shared canvas and SVG drawing commands keep screen and exported graphics in sync.
import { palette, fullName, lifespan, initials } from './layout.js';
export const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]
  );
const sans = 'DM Sans, Arial, sans-serif',
  serif = 'Baskervville, Georgia, serif';
const clipped = (s, max) => (s.length > max ? s.slice(0, max - 1) + '…' : s);
export function canopyArt(c) {
  return [
    { t: 'rect', x: c.x, y: c.y, w: c.w, h: c.h, r: 17, fill: c.tones[0], alpha: 0.58 },
    {
      t: 'rect',
      x: c.x + 0.6,
      y: c.y + 0.6,
      w: c.w - 1.2,
      h: c.h - 1.2,
      r: 16,
      stroke: c.tones[1],
      width: 1.2,
      dash: [4, 5]
    },
    {
      t: 'path',
      d: 'M ' + (c.x + 17) + ' ' + (c.y + 44) + ' h ' + (c.w - 34),
      stroke: c.tones[1],
      width: 0.8,
      alpha: 0.7
    },
    {
      t: 'crest',
      x: c.x + 15,
      y: c.y + 9,
      size: 25,
      index: c.index,
      ink: c.tones[2],
      src: c.crest
    },
    {
      t: 'text',
      x: c.x + 47,
      y: c.y + 27,
      s: clipped(c.name === 'Ungrouped' || c.mode === 'manual' ? c.name : c.name + ' family', 29),
      font: serif,
      size: 19,
      weight: 600,
      fill: c.tones[2]
    },
    {
      t: 'path',
      d: 'M ' + (c.x + c.w - 25) + ' ' + (c.y + 21) + ' l 3 3 -3 3',
      stroke: c.tones[2],
      width: 1.5
    }
  ];
}
export function bandArt(b, w, i) {
  return [
    { t: 'rect', x: 0, y: b.y, w, h: b.h, r: 0, fill: i % 2 ? '#EDF0E8' : '#F7F1E6', alpha: 0.39 },
    {
      t: 'path',
      d: 'M 10 ' + (b.y + b.h) + ' H ' + (w - 10),
      stroke: '#D7D3C8',
      width: 0.75,
      dash: [2, 6]
    },
    {
      t: 'text',
      x: b.label ? 62 : 23,
      y: b.y + b.h / 2 - 4,
      s: b.label || 'GEN',
      align: 'center',
      font: sans,
      size: 9,
      weight: 700,
      fill: '#73786C'
    },
    {
      t: 'text',
      x: b.label ? 62 : 23,
      y: b.y + b.h / 2 + 15,
      s: String(b.gen + 1).padStart(2, '0'),
      align: 'center',
      font: serif,
      size: 19,
      fill: '#626C5F'
    }
  ];
}
export function cardArt(c, selected = false, photos = true) {
  const p = c.p,
    w = c.w,
    h = c.h,
    x = 0,
    y = 0,
    kinship = c.spouseLabel || c.childLabel,
    fold = c.hiddenCount > 0;
  const a = [
    { t: 'rect', x: 1, y: 3, w, h, r: 10, fill: '#433C2E', alpha: 0.085 },
    {
      t: 'rect',
      x,
      y,
      w,
      h,
      r: 10,
      fill: palette[p.gender] || palette.other,
      stroke: selected ? palette.accent : '#B9B9AC',
      width: selected ? 2.8 : 1
    },
    {
      t: 'avatar',
      x: 10,
      y: 13,
      size: 40,
      src: photos ? p.photo : '',
      label: initials(p),
      gender: p.gender
    },
    {
      t: 'text',
      x: 59,
      y: kinship ? 23 : 29,
      s: clipped(fullName(p), 17),
      font: sans,
      size: 14.2,
      weight: 650,
      fill: '#263B32'
    },
    {
      t: 'text',
      x: 59,
      y: kinship ? 40 : 47,
      s: (p.deceased ? '†  ' : '') + lifespan(p),
      font: sans,
      size: 11.8,
      weight: 500,
      fill: '#4F5D55'
    }
  ];
  if (kinship || p.partner_only)
    a.push({
      t: 'text',
      x: 59,
      y: kinship ? 56 : 60,
      s: kinship || 'Spouse',
      font: sans,
      size: kinship ? 10.5 : 9,
      weight: kinship ? 700 : 600,
      fill: c.spouseLabel || !kinship ? '#765D2C' : '#435A39'
    });
  if (c.hasChildren) {
    a.push({
      t: 'rect',
      x: w - 26,
      y: -7,
      w: 17,
      h: 16,
      r: 7,
      fill: fold ? '#48674D' : '#FBFBF4',
      stroke: fold ? '#48674D' : '#93A48E',
      width: 1
    });
    a.push({
      t: 'text',
      x: w - 17.5,
      y: 5,
      s: fold ? '+' : '−',
      font: sans,
      size: 14,
      weight: 600,
      align: 'center',
      fill: fold ? '#FFFFFF' : '#536E56'
    });
  }
  if (fold) {
    const label = c.hiddenCount + ' hidden',
      width = 50 + label.length * 2.7;
    a.push(
      {
        t: 'rect',
        x: (w - width) / 2,
        y: -33,
        w: width,
        h: 21,
        r: 10,
        fill: '#E1ECD7',
        stroke: palette.accent,
        width: 1
      },
      { t: 'leaf', x: (w - width) / 2 + 8, y: -29, ink: palette.accent },
      {
        t: 'text',
        x: (w - width) / 2 + 25,
        y: -18,
        s: label,
        font: sans,
        size: 10.8,
        weight: 650,
        fill: '#3D593E'
      }
    );
  }
  return a;
}
export function summaryArt(c) {
  return [
    {
      t: 'rect',
      x: c.x,
      y: c.y,
      w: c.w,
      h: c.h,
      r: 12,
      fill: '#FFFCF5',
      stroke: c.tones[1],
      width: 1.5
    },
    { t: 'crest', x: c.x + 11, y: c.y + 14, size: 28, index: 0, ink: c.tones[2] },
    {
      t: 'text',
      x: c.x + 47,
      y: c.y + 28,
      s: clipped(c.g.name, 16),
      font: serif,
      size: 19,
      weight: 600,
      fill: '#2A4137'
    },
    {
      t: 'text',
      x: c.x + 13,
      y: c.y + 52,
      s: c.g.member_count + ' members · ' + c.g.generation_count + ' generations',
      font: sans,
      size: 12,
      fill: '#526257'
    },
    {
      t: 'text',
      x: c.x + 13,
      y: c.y + 73,
      s: 'Open →',
      font: sans,
      size: 12,
      weight: 700,
      fill: '#466948'
    }
  ];
}
const shield = 'M2 3 Q7 3 11 1 Q15 3 20 3 V12 Q19 18 11 22 Q3 18 2 12 Z';
const motifs = [
  'M7 16 Q13 12 14 5 M11 12 Q7 11 6 8 Q10 8 11 12 M12 10 Q13 6 17 6 Q16 10 12 10',
  'M5 14 L9 7 13 12 15 9 18 14 M6 16 Q9 14 12 16 T17 16'
];
const leaf =
  'M0 11 Q4 6 8 2 M2 8 Q-1 5 1 3 Q4 5 3 7 M5 6 Q5 0 10 0 Q10 4 5 6 M6 8 Q11 4 13 6 Q12 10 6 8';
export function draw(ctx, items, images) {
  for (const a of items) {
    ctx.save();
    ctx.globalAlpha = a.alpha ?? 1;
    ctx.lineWidth = a.width || 1;
    if (a.fill) ctx.fillStyle = a.fill;
    if (a.stroke) ctx.strokeStyle = a.stroke;
    if (a.dash) ctx.setLineDash(a.dash);
    if (a.t === 'rect') {
      ctx.beginPath();
      ctx.roundRect(a.x, a.y, a.w, a.h, a.r || 0);
      if (a.fill) ctx.fill();
      if (a.stroke) ctx.stroke();
    } else if (a.t === 'path') {
      const p = a.path || (a.path = new Path2D(a.d));
      if (a.fill) ctx.fill(p);
      if (a.stroke) ctx.stroke(p);
    } else if (a.t === 'text') {
      ctx.font = (a.weight || 400) + ' ' + a.size + 'px ' + a.font;
      ctx.textAlign = a.align || 'left';
      ctx.fillText(a.s, a.x, a.y);
    } else if (a.t === 'avatar' || a.t === 'crest') {
      const img = images.get(a.src),
        round = a.t === 'avatar';
      ctx.translate(a.x, a.y);
      if (round) {
        ctx.beginPath();
        ctx.arc(a.size / 2, a.size / 2, a.size / 2, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = '#F7F4E7';
        ctx.fillRect(0, 0, a.size, a.size);
      }
      if (img?.complete && img.naturalWidth) {
        const crop = Math.min(img.naturalWidth, img.naturalHeight);
        ctx.drawImage(
          img,
          (img.naturalWidth - crop) / 2,
          (img.naturalHeight - crop) / 2,
          crop,
          crop,
          0,
          0,
          a.size,
          a.size
        );
      } else if (round) {
        ctx.font = '600 ' + a.size * 0.33 + 'px ' + sans;
        ctx.textAlign = 'center';
        ctx.fillStyle = '#566A59';
        ctx.fillText(a.label, a.size / 2, a.size * 0.62);
      } else {
        ctx.scale(a.size / 24, a.size / 24);
        ctx.strokeStyle = a.ink;
        ctx.lineWidth = 1.2;
        ctx.stroke(new Path2D(shield));
        ctx.stroke(new Path2D(motifs[a.index % 2]));
      }
    } else if (a.t === 'leaf') {
      ctx.translate(a.x, a.y);
      ctx.strokeStyle = a.ink;
      ctx.stroke(new Path2D(leaf));
    }
    ctx.restore();
  }
}
export function svg(items, images) {
  return items
    .map((a) => {
      const style =
        ' fill="' +
        (a.fill || 'none') +
        '" stroke="' +
        (a.stroke || 'none') +
        '" stroke-width="' +
        (a.width || 1) +
        '" opacity="' +
        (a.alpha ?? 1) +
        '"' +
        (a.dash ? ' stroke-dasharray="' + a.dash.join(' ') + '"' : '');
      if (a.t === 'rect')
        return (
          '<rect x="' +
          a.x +
          '" y="' +
          a.y +
          '" width="' +
          a.w +
          '" height="' +
          a.h +
          '" rx="' +
          (a.r || 0) +
          '"' +
          style +
          '/>'
        );
      if (a.t === 'path') return '<path d="' + a.d + '"' + style + '/>';
      if (a.t === 'text')
        return (
          '<text x="' +
          a.x +
          '" y="' +
          a.y +
          '" text-anchor="' +
          (a.align === 'center' ? 'middle' : 'start') +
          '" font-family="' +
          a.font +
          '" font-size="' +
          a.size +
          '" font-weight="' +
          (a.weight || 400) +
          '" fill="' +
          a.fill +
          '">' +
          esc(a.s) +
          '</text>'
        );
      if (a.t === 'leaf')
        return (
          '<path transform="translate(' +
          a.x +
          ' ' +
          a.y +
          ')" d="' +
          leaf +
          '" fill="none" stroke="' +
          a.ink +
          '"/>'
        );
      const src = images.get(a.src),
        size = a.size;
      if (src || a.t === 'avatar') {
        const media = src
          ? '<image href="' +
            esc(src) +
            '" xlink:href="' +
            esc(src) +
            '" width="' +
            size +
            '" height="' +
            size +
            '" preserveAspectRatio="xMidYMid slice" clip-path="url(#' +
            (a.t === 'avatar' ? 'roundClip' : 'squareClip') +
            ')"/>'
          : '<circle cx="' +
            size / 2 +
            '" cy="' +
            size / 2 +
            '" r="' +
            size / 2 +
            '" fill="#F7F4E7"/><text x="' +
            size / 2 +
            '" y="' +
            size * 0.62 +
            '" font-family="' +
            sans +
            '" font-size="' +
            size * 0.33 +
            '" fill="#566A59" text-anchor="middle">' +
            esc(a.label) +
            '</text>';
        return '<g transform="translate(' + a.x + ' ' + a.y + ')">' + media + '</g>';
      }
      return (
        '<g transform="translate(' +
        a.x +
        ' ' +
        a.y +
        ') scale(' +
        size / 24 +
        ')" fill="none" stroke="' +
        a.ink +
        '" stroke-width="1.2"><path d="' +
        shield +
        '"/><path d="' +
        motifs[a.index % 2] +
        '"/></g>'
      );
    })
    .join('');
}
