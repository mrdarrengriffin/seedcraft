// java.util.HashSet<BlockPos> emulation: same iteration order as the JVM (tree features iterate HashSets of positions, and the
// order decides random-number consumption in decorators). Implements HashMap's table (capacity 16, load 0.75, doubling with
// order-preserving lo/hi split), bins of 9+ triggering resize below capacity 64 and red-black tree bins (treeify,
// putTreeVal insert-after-parent, moveRootToFront, split/untreeify on resize). Removal is only supported from plain bins
// (tree bins are untreeified first, which can differ from the JVM in rare overlap cases).

const posHash = (x, y, z) => { const h = (Math.imul(y + Math.imul(z, 31), 31) + x) | 0; return h ^ (h >>> 16); };

export class PosSet {
  constructor() { this.tab = null; this.size = 0; this.threshold = 0; }
  static hash(x, y, z) { return posHash(x, y, z); }
  has(x, y, z) {
    if (!this.tab) return false;
    const h = posHash(x, y, z);
    for (let e = this.tab[h & (this.tab.length - 1)]; e; e = e.next) if (e.h === h && e.x === x && e.y === y && e.z === z) return true;
    return false;
  }
  add(x, y, z) {
    if (!this.tab) this.resize();
    const tab = this.tab, n = tab.length, h = posHash(x, y, z), i = h & (n - 1);
    let p = tab[i];
    if (!p) tab[i] = node(h, x, y, z, null);
    else if (p.tree) { if (!this.putTreeVal(p, h, x, y, z)) return false; }
    else {
      for (let binCount = 0; ; binCount++) {
        if (p.h === h && p.x === x && p.y === y && p.z === z) return false;
        if (!p.next) {
          p.next = node(h, x, y, z, null);
          if (binCount >= 7) this.treeifyBin(h);
          break;
        }
        p = p.next;
      }
    }
    if (++this.size > this.threshold) this.resize();
    return true;
  }
  // iteration order
  *[Symbol.iterator]() { if (!this.tab) return; for (const b of this.tab) for (let e = b; e; e = e.next) yield [e.x, e.y, e.z]; }
  toArray() { const out = []; if (this.tab) for (const b of this.tab) for (let e = b; e; e = e.next) out.push([e.x, e.y, e.z]); return out; }
  // remove and return the first element in iteration order (iterator().next(); iterator.remove())
  shift() {
    if (!this.tab) return null;
    const tab = this.tab;
    for (let i = this.cursor ?? 0; i < tab.length; i++) {
      const e = tab[i];
      if (!e) continue;
      if (e.tree) untreeifyBin(tab, i);
      const f = tab[i];
      tab[i] = f.next; if (f.next) f.next.prev = null;
      this.size--;
      return [f.x, f.y, f.z];
    }
    return null;
  }
  get empty() { return this.size === 0; }

  resize() {
    const old = this.tab, oldCap = old ? old.length : 0;
    const cap = oldCap > 0 ? oldCap * 2 : 16;
    this.threshold = (cap * 0.75) | 0;
    const tab = new Array(cap).fill(null);
    this.tab = tab;
    if (!old) return;
    for (let j = 0; j < oldCap; j++) {
      const e = old[j];
      if (!e) continue;
      if (!e.next) { e.prev = null; tab[e.h & (cap - 1)] = e; continue; }
      let loH = null, loT = null, hiH = null, hiT = null, lc = 0, hc = 0;
      for (let p = e, next; p; p = next) {
        next = p.next; p.next = null;
        if ((p.h & oldCap) === 0) { p.prev = loT; if (!loT) loH = p; else loT.next = p; loT = p; lc++; }
        else { p.prev = hiT; if (!hiT) hiH = p; else hiT.next = p; hiT = p; hc++; }
      }
      if (e.tree) {
        if (loH) { if (lc <= 6) tab[j] = untreeify(loH); else { tab[j] = loH; if (hiH) treeify(tab, loH); else tab[j] = loH; } }
        if (hiH) { if (hc <= 6) tab[j + oldCap] = untreeify(hiH); else { tab[j + oldCap] = hiH; if (loH) treeify(tab, hiH); } }
      } else {
        for (let p = loH; p; p = p.next) p.prev = null;
        for (let p = hiH; p; p = p.next) p.prev = null;
        tab[j] = loH; tab[j + oldCap] = hiH;
      }
    }
  }
  treeifyBin(h) {
    const tab = this.tab, n = tab.length;
    if (n < 64) { this.resize(); return; }
    const i = h & (n - 1);
    let prev = null;
    for (let e = tab[i]; e; e = e.next) { e.tree = true; e.prev = prev; e.left = e.right = e.parent = null; e.red = false; prev = e; }
    treeify(tab, tab[i]);
  }
  putTreeVal(first, h, x, y, z) {
    let root = first; while (root.parent) root = root.parent;
    let p = root;
    for (;;) {
      let dir;
      if (p.h > h) dir = -1; else if (p.h < h) dir = 1;
      else { if (p.x === x && p.y === y && p.z === z) return false; dir = cmpPos(x, y, z, p); }
      const xp = p;
      p = dir <= 0 ? p.left : p.right;
      if (!p) {
        const xpn = xp.next, nn = node(h, x, y, z, xpn);
        nn.tree = true; nn.left = nn.right = null; nn.red = false;
        if (dir <= 0) xp.left = nn; else xp.right = nn;
        xp.next = nn; nn.parent = nn.prev = xp;
        if (xpn) xpn.prev = nn;
        moveRootToFront(this.tab, balanceInsertion(root, nn));
        return true;
      }
    }
  }
}
function node(h, x, y, z, next) { return { h, x, y, z, next, prev: null, tree: false, left: null, right: null, parent: null, red: false }; }
// equal spread hashes: compareComparables is unavailable for BlockPos (Comparable via superclass) → tieBreakOrder uses
// identity hashes in the JVM; we fall back to coordinates (never hit for positions within a few blocks of each other).
function cmpPos(x, y, z, p) { return y !== p.y ? (y < p.y ? -1 : 1) : z !== p.z ? (z < p.z ? -1 : 1) : x < p.x ? -1 : 1; }
function untreeify(head) { for (let p = head; p; p = p.next) { p.tree = false; p.left = p.right = p.parent = null; p.prev = null; } return head; }
function untreeifyBin(tab, i) { tab[i] = untreeify(tab[i]); }
function treeify(tab, head) {
  let root = null;
  for (let x = head, next; x; x = next) {
    next = x.next; x.left = x.right = null; x.tree = true;
    if (!root) { x.parent = null; x.red = false; root = x; continue; }
    for (let p = root; ;) {
      const dir = p.h > x.h ? -1 : p.h < x.h ? 1 : cmpPos(x.x, x.y, x.z, p);
      const xp = p;
      p = dir <= 0 ? p.left : p.right;
      if (!p) { x.parent = xp; if (dir <= 0) xp.left = x; else xp.right = x; root = balanceInsertion(root, x); break; }
    }
  }
  moveRootToFront(tab, root);
}
function moveRootToFront(tab, root) {
  const n = tab.length, i = root.h & (n - 1), first = tab[i];
  if (root !== first) {
    tab[i] = root;
    const rp = root.prev, rn = root.next;
    if (rn) rn.prev = rp;
    if (rp) rp.next = rn;
    if (first) first.prev = root;
    root.next = first; root.prev = null;
  }
}
function rotateLeft(root, p) {
  let r, pp, rl;
  if (p && (r = p.right)) {
    if ((rl = p.right = r.left)) rl.parent = p;
    if (!(pp = r.parent = p.parent)) (root = r).red = false;
    else if (pp.left === p) pp.left = r; else pp.right = r;
    r.left = p; p.parent = r;
  }
  return root;
}
function rotateRight(root, p) {
  let l, pp, lr;
  if (p && (l = p.left)) {
    if ((lr = p.left = l.right)) lr.parent = p;
    if (!(pp = l.parent = p.parent)) (root = l).red = false;
    else if (pp.right === p) pp.right = l; else pp.left = l;
    l.right = p; p.parent = l;
  }
  return root;
}
function balanceInsertion(root, x) {
  x.red = true;
  for (let xp, xpp, xppl, xppr; ;) {
    if (!(xp = x.parent)) { x.red = false; return x; }
    else if (!xp.red || !(xpp = xp.parent)) return root;
    if (xp === (xppl = xpp.left)) {
      if ((xppr = xpp.right) && xppr.red) { xppr.red = false; xp.red = false; xpp.red = true; x = xpp; }
      else {
        if (x === xp.right) { root = rotateLeft(root, x = xp); xpp = (xp = x.parent) ? xp.parent : null; }
        if (xp) { xp.red = false; if (xpp) { xpp.red = true; root = rotateRight(root, xpp); } }
      }
    } else {
      if (xppl && xppl.red) { xppl.red = false; xp.red = false; xpp.red = true; x = xpp; }
      else {
        if (x === xp.left) { root = rotateRight(root, x = xp); xpp = (xp = x.parent) ? xp.parent : null; }
        if (xp) { xp.red = false; if (xpp) { xpp.red = true; root = rotateLeft(root, xpp); } }
      }
    }
  }
}
