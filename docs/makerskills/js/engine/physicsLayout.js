function normalizeAngleDiff(angle, refAngle) {
  let diff = angle - refAngle;
  while (diff > Math.PI) diff -= 2 * Math.PI;
  while (diff < -Math.PI) diff += 2 * Math.PI;
  return diff;
}

function ccw(ax, ay, bx, by, cx, cy) {
  return (cy - ay) * (bx - ax) > (by - ay) * (cx - ax);
}

function segmentsStrictlyIntersect(a, b, c, d) {
  if (a === c || a === d || b === c || b === d) return false;
  return (
    ccw(a.x, a.y, c.x, c.y, d.x, d.y) !== ccw(b.x, b.y, c.x, c.y, d.x, d.y) &&
    ccw(a.x, a.y, b.x, b.y, c.x, c.y) !== ccw(a.x, a.y, b.x, b.y, d.x, d.y)
  );
}

export function resolveMolecularCollisions(nodes, bonds, iterations = 160) {
  const minPadding = 14;

  for (let iter = 0; iter < iterations; iter++) {
    nodes.forEach((n) => {
      if (n.parentAnchor && n.idealAngle !== undefined) {
        const dx = n.x - n.parentAnchor.x;
        const dy = n.y - n.parentAnchor.y;
        let dist = Math.hypot(dx, dy) || 1;
        const minDist = n.parentAnchor.r + n.r + (n.idealGap || 24);
        if (dist < minDist) dist = minDist;

        let diff = normalizeAngleDiff(Math.atan2(dy, dx), n.idealAngle);
        const maxDev = n.maxAngleDeviation !== undefined ? n.maxAngleDeviation : 0.28;
        if (diff > maxDev) diff = maxDev;
        if (diff < -maxDev) diff = -maxDev;

        const corrected = n.idealAngle + diff * 0.82;
        n.x = n.parentAnchor.x + Math.cos(corrected) * dist;
        n.y = n.parentAnchor.y + Math.sin(corrected) * dist;
      }
    });

    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);
        const minDist = a.r + b.r + minPadding;

        if (dist < minDist) {
          if (dist < 0.1) {
            dx = i % 2 === 0 ? 1 : -1;
            dy = -1;
            dist = Math.hypot(dx, dy);
          }
          const overlap = minDist - dist;
          const nx = dx / dist;
          const ny = dy / dist;
          const weightA = a.isHeavyDomain ? 0.15 : b.r / (a.r + b.r);
          const weightB = b.isHeavyDomain ? 0.15 : a.r / (a.r + b.r);
          const sumW = weightA + weightB || 1;

          a.x -= nx * overlap * (weightA / sumW);
          a.y -= ny * overlap * (weightA / sumW);
          b.x += nx * overlap * (weightB / sumW);
          b.y += ny * overlap * (weightB / sumW);
        }
      }
    }

    bonds.forEach((bond) => {
      const A = bond.source;
      const B = bond.target;
      const abx = B.x - A.x;
      const aby = B.y - A.y;
      const abLenSq = abx * abx + aby * aby;
      if (abLenSq < 1) return;

      for (let i = 0; i < nodes.length; i++) {
        const C = nodes[i];
        if (C === A || C === B) continue;
        const tProj = ((C.x - A.x) * abx + (C.y - A.y) * aby) / abLenSq;
        if (tProj <= 0.08 || tProj >= 0.92) continue;

        let dx = C.x - (A.x + tProj * abx);
        let dy = C.y - (A.y + tProj * aby);
        let dist = Math.hypot(dx, dy);
        const minClearance = C.r + 16;

        if (dist < minClearance) {
          if (dist < 0.1) {
            dx = -aby;
            dy = abx;
            dist = Math.hypot(dx, dy) || 1;
          }
          const push = (minClearance - dist) * 0.85;
          const nx = dx / dist;
          const ny = dy / dist;
          if (!C.isHeavyDomain) {
            C.x += nx * push;
            C.y += ny * push;
          }
          if (!B.isHeavyDomain) {
            B.x -= nx * push * 0.35;
            B.y -= ny * push * 0.35;
          }
        }
      }
    });

    bonds.forEach((bond) => {
      const { source, target } = bond;
      const dx = target.x - source.x;
      const dy = target.y - source.y;
      const dist = Math.hypot(dx, dy) || 1;
      const idealDist = source.r + target.r + (bond.idealGap || 24);
      const diff = (dist - idealDist) * 0.14;
      const nx = dx / dist;
      const ny = dy / dist;

      target.x -= nx * diff * 0.8;
      target.y -= ny * diff * 0.8;
      if (!source.isHeavyDomain) {
        source.x += nx * diff * 0.2;
        source.y += ny * diff * 0.2;
      }
    });

    if (iter % 15 === 0) {
      for (let i = 0; i < bonds.length; i++) {
        for (let j = i + 1; j < bonds.length; j++) {
          if (segmentsStrictlyIntersect(bonds[i].source, bonds[i].target, bonds[j].source, bonds[j].target)) {
            [bonds[i].target, bonds[j].target].forEach((tNode) => {
              if (tNode.parentAnchor && tNode.idealAngle !== undefined) {
                const d = tNode.parentAnchor.r + tNode.r + (tNode.idealGap || 26);
                tNode.x = tNode.parentAnchor.x + Math.cos(tNode.idealAngle) * d;
                tNode.y = tNode.parentAnchor.y + Math.sin(tNode.idealAngle) * d;
              }
            });
          }
        }
      }
    }
  }
}

export function computeBestExceptionCurve(A, B, nodes, offsetX, offsetY, laneIndex) {
  const ax = A.x + offsetX;
  const ay = A.y + offsetY;
  const bx = B.x + offsetX;
  const by = B.y + offsetY;
  const dx = bx - ax;
  const dy = by - ay;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  const px = -uy;
  const py = ux;

  const p0 = { x: ax + ux * (A.r + 2), y: ay + uy * (A.r + 2) };
  const p1 = { x: bx - ux * (B.r + 7), y: by - uy * (B.r + 7) };
  const midX = (p0.x + p1.x) / 2;
  const midY = (p0.y + p1.y) / 2;

  const shift = (laneIndex % 4) * 14;
  const bends = [0, 32 + shift, -(32 + shift), 72 + shift, -(72 + shift), 125 + shift, -(125 + shift), 190 + shift, -(190 + shift)];
  let bestCtrl = { x: midX + px * (32 + shift), y: midY + py * (32 + shift) };
  let bestHits = Infinity;

  for (const bend of bends) {
    const ctrl = { x: midX + px * bend, y: midY + py * bend };
    let hits = 0;
    for (let s = 1; s < 18; s++) {
      const t = s / 18;
      const mt = 1 - t;
      const qx = mt * mt * p0.x + 2 * mt * t * ctrl.x + t * t * p1.x;
      const qy = mt * mt * p0.y + 2 * mt * t * ctrl.y + t * t * p1.y;
      for (const n of nodes) {
        if (n === A || n === B) continue;
        if (Math.hypot(qx - (n.x + offsetX), qy - (n.y + offsetY)) < n.r + 12) {
          hits++;
          break;
        }
      }
    }
    if (hits < bestHits) {
      bestHits = hits;
      bestCtrl = ctrl;
      if (hits === 0) break;
    }
  }

  return `M ${Math.round(p0.x)} ${Math.round(p0.y)} Q ${Math.round(bestCtrl.x)} ${Math.round(bestCtrl.y)} ${Math.round(p1.x)} ${Math.round(p1.y)}`;
}