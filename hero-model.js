// exsay - 3D character from the character card (person23).
// The figure is modelled with signed distance functions and sampled once into a skinned point cloud:
// x, y, z, normal x/y/z, albedo, material kind, bone A, bone B, weight of A  (11 floats per point).
// Runs as a Web Worker so building it never stalls the page; the page can also load it as a fallback.
(function (self) {
  'use strict';

  const clamp01 = t => Math.min(1, Math.max(0, t));

  function rbox(x, y, z, bx, by, bz, r) {
    const qx = Math.abs(x) - bx + r;
    const qy = Math.abs(y) - by + r;
    const qz = Math.abs(z) - bz + r;
    const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0);
    return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, qy, qz), 0) - r;
  }

  function ell(x, y, z, rx, ry, rz) {
    const k0 = Math.hypot(x / rx, y / ry, z / rz);
    const k1 = Math.hypot(x / (rx * rx), y / (ry * ry), z / (rz * rz));
    return k0 * (k0 - 1) / k1;
  }
  // capsule from a to b whose radius goes r1 -> r2
  function cap(x, y, z, ax, ay, az, bx, by, bz, r1, r2) {
    const px = x - ax, py = y - ay, pz = z - az, qx = bx - ax, qy = by - ay, qz = bz - az;
    const h = clamp01((px * qx + py * qy + pz * qz) / (qx * qx + qy * qy + qz * qz));
    return Math.hypot(px - qx * h, py - qy * h, pz - qz * h) - (r1 + (r2 - r1) * h);
  }
  function smin(a, b, k) {
    const h = clamp01(0.5 + 0.5 * (b - a) / k);
    return b + (a - b) * h - k * h * (1 - h);
  }

  // material out-params (only filled when wantMat)
  let matAlb = 0, matKind = 0, matA = 0, matB = 0, matW = 1;
  let cArm = 0, cLeg = 0, cShoe = 0, cBody = 0, cWaist = 0;   // component distances from the last heroSdf call

  // skinning: each point follows part A with weight w and part B with 1 - w, so joints bend softly
  // parts: 0 pelvis, 1 chest, 2 head, 3/4 right upper/fore arm, 5/6 left upper/fore arm,
  //        7/8 right thigh/shin, 9/10 left thigh/shin
  const sstep = (e0, e1, v) => { const u = clamp01((v - e0) / (e1 - e0)); return u * u * (3 - 2 * u); };
  function skinArm(x, y, z) {
    const ax = Math.abs(x), side = x >= 0 ? 0 : 1, UA = 3 + side * 2, FA = 4 + side * 2;
    // position along the arm relative to the elbow (upper arm 0.29 long, forearm 0.24)
    const hU = ((ax - 0.25) * 0.04 + (y - 1.4) * -0.28 + z * 0.02) / (0.04 * 0.04 + 0.28 * 0.28 + 0.02 * 0.02);
    const hF = ((ax - 0.29) * -0.01 + (y - 1.12) * -0.235 + (z - 0.02) * 0.02) / (0.01 * 0.01 + 0.235 * 0.235 + 0.02 * 0.02);
    const along = hU < 1 ? (hU - 1) * 0.29 : hF * 0.24;
    const wFA = sstep(-0.05, 0.05, along);
    if (wFA > 0) { matA = FA; matB = UA; matW = wFA; }
    else { matA = UA; matB = 1; matW = sstep(0, 0.1, hU * 0.29); }                             // shoulder
  }
  function skinPants(x, y) {
    const side = x >= 0 ? 0 : 1, TH = 7 + side * 2, SH = 8 + side * 2;
    if (y < 0.5) { matA = SH; matB = TH; matW = 1 - sstep(0.38, 0.52, y); }                       // knee
    else { matA = TH; matB = 0; matW = 1 - sstep(0.72, 0.88, y); }                               // hip
  }
  function skinTorso(y) { matA = 1; matB = 0; matW = sstep(0.97, 1.07, y); }                    // waist
 // kind: 0 matte, 1 blue mirror lens, 2 glossy black
  function heroSdf(x, y, z, wantMat) {
    const ax = Math.abs(x); // mirrored left/right parts

    // ---- head, face, hands ----
    let skin = ell(x, y - 1.7, z, 0.084, 0.108, 0.098);                               // skull
    skin = smin(skin, ell(x, y - 1.625, z - 0.025, 0.064, 0.05, 0.07), 0.03);          // jaw + chin
    skin = Math.min(skin, cap(x, y, z, 0, 1.69, 0.093, 0, 1.645, 0.112, 0.014, 0.017)); // nose
    skin = Math.min(skin, ell(x, y - 1.617, z - 0.088, 0.024, 0.009, 0.012));           // lips
    skin = Math.min(skin, ell(ax - 0.085, y - 1.69, z + 0.01, 0.018, 0.033, 0.024));    // ears
    skin = Math.min(skin, cap(x, y, z, 0, 1.47, -0.005, 0, 1.62, -0.015, 0.046, 0.044)); // neck
    skin = Math.min(skin, ell(ax - 0.272, y - 0.795, z - 0.045, 0.033, 0.055, 0.028));  // hands

    // ---- messy hair: volume on top, layered sides, longer at the back, jagged fringe ----
    let hair = ell(x, y - 1.775, z + 0.005, 0.112, 0.075, 0.122);
    hair = smin(hair, ell(x, y - 1.7, z + 0.03, 0.11, 0.105, 0.105), 0.035);
    hair = smin(hair, ell(x, y - 1.63, z + 0.06, 0.1, 0.075, 0.07), 0.03);             // mullet at the nape
    let fringe = ell(x, y - 1.76, z - 0.045, 0.108, 0.055, 0.075);
    fringe = Math.max(fringe, 1.722 + 0.014 * Math.sin(x * 95 + 1.3) - y);              // strands end above the shades
    hair = smin(hair, fringe, 0.02);
    hair += 0.009 * Math.sin(x * 75 + z * 45) * Math.sin(y * 70 + x * 35) + 0.004 * Math.sin(z * 120 + y * 90);
    hair = Math.max(hair, -rbox(x, y - 1.63, z - 0.1, 0.07, 0.1, 0.07, 0.02));          // keep the face open

    // ---- wraparound sport shades ----
    const ring = Math.hypot(x, z - 0.003) - 0.1;
    const shadeH = 0.022 + 0.008 * clamp01(1 - ax / 0.07);                             // deeper lenses in front
    const glasses = Math.max(Math.abs(ring) - 0.013, Math.abs(y - 1.705 + 0.004 * ax / 0.1) - shadeH, -z - 0.035);

    // ---- cropped boxy bomber ----
    let jacketBody = rbox(x, y - 1.25, z, 0.235, 0.21, 0.14, 0.07);
    jacketBody = smin(jacketBody, cap(x, y, z, -0.235, 1.42, 0, 0.235, 1.42, 0, 0.085, 0.085), 0.05); // dropped shoulders
    const upperArm = cap(ax, y, z, 0.25, 1.4, 0, 0.29, 1.12, 0.02, 0.09, 0.085);                    // sleeves
    const foreArm = cap(ax, y, z, 0.29, 1.12, 0.02, 0.28, 0.885, 0.04, 0.085, 0.08);
    let jacket = Math.min(smin(jacketBody, upperArm, 0.03), foreArm);
    const hem = rbox(x, y - 1.03, z, 0.225, 0.032, 0.135, 0.03);                        // elastic waist band
    const cuff = cap(ax, y, z, 0.282, 0.92, 0.035, 0.28, 0.87, 0.04, 0.078, 0.078);     // sleeve cuffs
    jacket = Math.min(jacket, hem, cuff);

    // ---- big fluffy fur collar + fur along the open front ----
    const lapelX = yy => 0.075 + (yy - 1.0) * 0.06;
    let fur = cap(ax, y, z, lapelX(1.5), 1.5, 0.12, lapelX(1.03), 1.03, 0.15, 0.048, 0.034);
    let collar = ell(x, y - 1.51, z + 0.005, 0.2, 0.075, 0.155);
    collar = Math.max(collar, -rbox(x, y - 1.47, z - 0.1, 0.065, 0.09, 0.08, 0.02));      // open at the throat
    fur = smin(fur, collar, 0.03);
    fur += 0.013 * Math.sin(x * 80 + y * 30) * Math.sin(y * 95) * Math.sin(z * 85 + x * 40);

    // ---- shirt collar points ----
    const shirt = cap(ax, y, z, 0.018, 1.545, 0.07, 0.055, 1.5, 0.085, 0.018, 0.012);

    // ---- very wide high-rise trousers: two deep legs, soft pleats, pressed crease, hem breaking on the shoes ----
    const waistBox = rbox(x, y - 0.89, z, 0.205, 0.14, 0.135, 0.06);                    // waist + seat
    let pants = waistBox;
    const lt = clamp01((0.9 - y) / 0.85);                                               // 0 at the hip, 1 at the hem
    const legX = 0.1 + 0.045 * lt, legRX = 0.1 + 0.035 * lt, legRZ = 0.125 + 0.045 * lt;
    const llx = ax - legX;
    const legA = Math.atan2(z, llx);                                                    // angle around the leg
    let leg = (Math.hypot(llx / legRX, z / legRZ) - 1) * Math.min(legRX, legRZ);
    leg = Math.max(leg, y - 0.92, 0.02 - y);
    const fold = Math.sin(legA * 7 + y * 3);
    leg += 0.006 * fold * (0.4 + 0.6 * clamp01(z / legRZ))                              // pleats, deeper at the front
      + 0.006 * clamp01((0.14 - y) / 0.1) * Math.sin(y * 70);                            // break above the shoe
    pants = smin(pants, leg, 0.05);

    // ---- black leather shoes: rounded toe box peeking out from the hem, thin sole ----
    const shx = ax - 0.145;
    let shoes = Math.max(ell(shx, y - 0.045, z - 0.07, 0.058, 0.045, 0.15), -y);
    shoes = Math.min(shoes, rbox(shx, y - 0.012, z - 0.07, 0.062, 0.012, 0.155, 0.01));

    const d = Math.min(skin, hair, glasses, jacket, fur, shirt, pants, shoes);
    // each limb / body piece on its own, including the sides hidden inside the body at rest
    cArm = Math.min(upperArm, foreArm, cuff);
    cLeg = leg; cShoe = shoes; cBody = Math.min(jacketBody, hem); cWaist = waistBox;
    if (wantMat) {
      // skinning: each point follows part A with weight w and part B with 1 - w, so joints bend softly
      // parts: 0 pelvis, 1 chest, 2 head, 3/4 right upper/fore arm, 5/6 left upper/fore arm,
      //        7/8 right thigh/shin, 9/10 left thigh/shin
      matA = 1; matB = 0; matW = 1;
      if (d === hair || d === glasses) matA = 2;
      else if (d === skin && y > 1.47) { matA = 2; matB = 1; matW = sstep(1.47, 1.56, y); }        // neck
      else if (d === skin || d === cuff) matA = 4 + (x >= 0 ? 0 : 2);                             // hands
      else if (d === jacket && ax > 0.2 && Math.min(upperArm, foreArm) < jacketBody + 0.004) skinArm(x, y, z);
      else if (d === shoes) matA = 8 + (x >= 0 ? 0 : 2);
      else if (d === pants) skinPants(x, y);
      else skinTorso(y);

      matKind = 0;
      if (d === skin) matAlb = 0.86;
      else if (d === hair) matAlb = 0.12 + 0.05 * Math.sin(x * 140 + y * 60);
      else if (d === glasses) {
        // lens only on the front of the band, thick black frame around it
        const lens = z > 0.04 && Math.abs(y - 1.705 + 0.004 * ax / 0.1) < shadeH - 0.006 && ax > 0.012 && ax < 0.088;
        matKind = lens ? 1 : 2;
        matAlb = lens ? 0.35 : 0.05;
      }
      else if (d === fur) matAlb = 0.84 + 0.1 * Math.sin(x * 160 + y * 210);
      else if (d === shirt) matAlb = 0.97;
      else if (d === pants) {
        matAlb = 0.4 - 0.12 * Math.max(0, -fold);                                         // shadowed fold valleys
        if (y < 0.9 && z > 0 && Math.abs(llx) < 0.007) matAlb = 0.55;                     // pressed front crease
      }
      else if (d === shoes) { matAlb = y < 0.024 ? 0.22 : 0.06; matKind = y < 0.024 ? 0 : 2; }
      else {
        matAlb = 0.14;
        if (d === hem) matAlb = 0.1 + 0.08 * (Math.sin(x * 140) > 0 ? 1 : 0);                // ribbing
        // the open front shows shirt + tie, with zips running along the fur
        if (z > 0.09 && y > 1.0) {
          const lx = lapelX(y);
          if (ax < 0.017 + (1.5 - y) * 0.012) matAlb = 0.06;                               // tie
          else if (ax < lx - 0.02) matAlb = 0.97;                                          // shirt
          else if (Math.abs(ax - (lx + 0.05)) < 0.006 && (y * 130) % 1 < 0.6) matAlb = 0.75; // zipper teeth
        }
      }
    }
    return d;
  }

  // ---- sample the surface into points ----
  const HB = { x0: -0.45, x1: 0.45, y0: 0, y1: 1.92, z0: -0.3, z1: 0.3, coarse: 0.03, fine: 0.0075 };
  const heroTmp = [];

  // opts: { coarse, fine } grid steps; fine = spacing of the surface points
  function buildHeroPoints(opts) {
    if (opts) { HB.coarse = opts.coarse; HB.fine = opts.fine; }
    const C = HB.coarse, F = HB.fine, sub = Math.round(C / F);
    const nx = Math.ceil((HB.x1 - HB.x0) / C), nz = Math.ceil((HB.z1 - HB.z0) / C);
    const ny = Math.ceil((HB.y1 - HB.y0) / HB.coarse);
    for (let iy = 0; iy < ny; iy++) {
      const cyc = HB.y0 + (iy + 0.5) * C;
      for (let ix = 0; ix < nx; ix++) {
        const cx = HB.x0 + (ix + 0.5) * C;
        for (let iz = 0; iz < nz; iz++) {
          const cz = HB.z0 + (iz + 0.5) * C;
          if (Math.abs(heroSdf(cx, cyc, cz, false)) > C * 0.9 && !piecesNear(C * 0.9)) continue;
          for (let a = 0; a < sub; a++) for (let b = 0; b < sub; b++) for (let c = 0; c < sub; c++) {
            const x = cx - C / 2 + (a + 0.5) * F, y = cyc - C / 2 + (b + 0.5) * F, z = cz - C / 2 + (c + 0.5) * F;
            const d = heroSdf(x, y, z, false);
            if (Math.abs(d) > F * 0.6) {
              if (d < -0.003) {
                for (let piece = 0; piece < PIECES; piece++) {
                  heroSdf(x, y, z, false);
                  if (Math.abs(pieceVal(piece)) <= F * 0.6) addHiddenPoint(piece, x, y, z);
                }
              }
              continue;
            }
            const e = 0.002;
            const k1 = heroSdf(x + e, y - e, z - e, false);
            const k2 = heroSdf(x - e, y - e, z + e, false);
            const k3 = heroSdf(x - e, y + e, z - e, false);
            const k4 = heroSdf(x + e, y + e, z + e, false);
            let gx = k1 - k2 - k3 + k4, gy = -k1 - k2 + k3 + k4, gz = -k1 + k2 - k3 + k4;
            const gl = Math.hypot(gx, gy, gz) || 1;
            gx /= gl; gy /= gl; gz /= gl;
            const sx = x - gx * d, sy = y - gy * d, sz = z - gz * d;   // snap onto the surface
            heroSdf(sx, sy, sz, true);
            heroTmp.push(sx, sy, sz, gx, gy, gz, matAlb, matKind, matA, matB, matW);
          }
        }
      }
    }
    addJointFillers();
    const pts = new Float32Array(heroTmp);
    heroTmp.length = 0;
    return pts;
  }

  // component ids for the separately sampled pieces
  const PIECES = 5; // 0 sleeves, 1 trouser legs, 2 shoes, 3 jacket body, 4 trouser waist
  const pieceVal = i => i === 0 ? cArm : i === 1 ? cLeg : i === 2 ? cShoe : i === 3 ? cBody : cWaist;
  const pieceSdf = (i, x, y, z) => { heroSdf(x, y, z, false); return pieceVal(i); };
  const piecesNear = lim => Math.abs(cArm) <= lim || Math.abs(cLeg) <= lim || Math.abs(cShoe) <= lim ||
    Math.abs(cBody) <= lim || Math.abs(cWaist) <= lim;

  // A limb pressed against the body (inner side of a sleeve, inner side of a trouser leg, the body under
  // the arm) has no outer surface in the merged model, so moving it would show a hollow. Each piece's own
  // surface is sampled too wherever it is buried inside the body: invisible at rest, real cloth once the
  // limb moves away. The point is bound to the piece whose surface it lies on.
  function addHiddenPoint(piece, x, y, z) {
    const d = pieceSdf(piece, x, y, z);
    const e = 0.002;
    const k1 = pieceSdf(piece, x + e, y - e, z - e);
    const k2 = pieceSdf(piece, x - e, y - e, z + e);
    const k3 = pieceSdf(piece, x - e, y + e, z - e);
    const k4 = pieceSdf(piece, x + e, y + e, z + e);
    let gx = k1 - k2 - k3 + k4, gy = -k1 - k2 + k3 + k4, gz = -k1 + k2 - k3 + k4;
    const gl = Math.hypot(gx, gy, gz) || 1;
    gx /= gl; gy /= gl; gz /= gl;
    const sx = x - gx * d, sy = y - gy * d, sz = z - gz * d;
    if (heroSdf(sx, sy, sz, false) > -0.002) return;   // only the buried parts
    matKind = 0;
    if (piece === 0) { matAlb = 0.14; skinArm(sx, sy, sz); }
    else if (piece === 1) { matAlb = 0.38; skinPants(sx, sy); }
    else if (piece === 2) { matAlb = 0.06; matKind = 2; matA = 8 + (sx >= 0 ? 0 : 2); matB = matA; matW = 1; }
    else if (piece === 3) { matAlb = 0.14; skinTorso(sy); }
    else { matAlb = 0.38; if (sy < 0.88) skinPants(sx, sy); else skinTorso(sy); }
    heroTmp.push(sx, sy, sz, gx, gy, gz, matAlb, matKind, matA, matB, matW);
  }

  // The model is a hollow shell of points. Bending a joint opens a small gap at the crease, so each joint
  // gets a ball of points just *inside* the surface: invisible at rest, it plugs the gap once the joint
  // opens. A ball centred on the joint's pivot maps onto itself however the joint turns, so it is bound
  // rigidly to one bone, and it is clipped to that bone's own piece (sleeve, trouser leg, jacket) so it
  // can never bulge out of the body as a round lump when the limb moves away.
  // [x, y, z, radius, mirrored, part for +x side, part for -x side]
  const JOINT_FILLERS = [
    [0.25, 1.4, 0, 0.088, true, 3, 5],       // shoulders (upper arm)
    [0.29, 1.12, 0.02, 0.08, true, 4, 6],    // elbows (forearm)
    [0, 1.5, -0.01, 0.044, false, 2, 2],     // neck (head)
    [0, 1.0, 0, 0.12, false, 1, 1],          // waist (chest)
    [0.12, 1.0, 0, 0.11, true, 1, 1],
    [0.11, 0.84, 0, 0.12, true, 7, 9],       // hips (thigh)
    [0.135, 0.45, 0, 0.11, true, 8, 10],     // knees (shin)
  ];
  function addJointFillers() {
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (const [jx, jy, jz, r, mirrored, partR, partL] of JOINT_FILLERS) {
      for (const sx of mirrored ? [1, -1] : [1]) {
        const part = sx > 0 ? partR : partL;
        const count = Math.ceil(4 * Math.PI * r * r / (HB.fine * HB.fine * 0.87));
        for (let i = 0; i < count; i++) {
          // fibonacci sphere
          const ny = 1 - 2 * (i + 0.5) / count, rr = Math.sqrt(1 - ny * ny), a = i * golden;
          const nx = Math.cos(a) * rr, nz = Math.sin(a) * rr;
          const x = sx * jx + nx * r, y = jy + ny * r, z = jz + nz * r;
          if (heroSdf(x, y, z, false) > -0.004) continue;   // only where it is hidden inside the body
          // ...and inside the piece it moves with
          const own = part >= 3 && part <= 6 ? cArm : part >= 7 ? cLeg : part === 1 ? cBody : -1;
          if (own > -0.004) continue;
          heroSdf(x, y, z, true);                            // material of the surrounding cloth / skin
          heroTmp.push(x, y, z, nx, ny, nz, matAlb, matKind, part, part, 1);
        }
      }
    }
  }

  self.buildHeroPoints = buildHeroPoints;

  // inside a worker: build when the page says how fine, hand the buffer over without copying
  if (typeof window === 'undefined') {
    self.onmessage = e => {
      const pts = buildHeroPoints(e.data);
      self.postMessage(pts, [pts.buffer]);
    };
  }
})(self);
