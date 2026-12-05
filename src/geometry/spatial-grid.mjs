import { NUMERICAL_EPS_MM as EPS } from './pmc-geometry.mjs';

/** XY broad phase for one physical PMC. The query includes both edge cells
 * and a numerical margin. Callers still check exact XYZ AABB geometry. */
export class SpatialGrid {
  #cells = new Map();
  #entries = new Map();
  #cellMm;

  constructor(cellMm) {
    if (!Number.isFinite(cellMm) || cellMm<10 || cellMm>5000) throw new RangeError('Invalid grid cell size');
    this.#cellMm=cellMm;
  }

  #keys(box, padding=0) {
    if (!box || ![box.x,box.y,box.w,box.l].every(Number.isFinite) || box.w<=0 || box.l<=0) {
      throw new RangeError('Invalid grid bounds');
    }
    const x0=Math.floor((box.x-padding)/this.#cellMm), y0=Math.floor((box.y-padding)/this.#cellMm);
    const x1=Math.floor((box.x+box.w+padding)/this.#cellMm), y1=Math.floor((box.y+box.l+padding)/this.#cellMm);
    if (![x0,y0,x1,y1].every(Number.isSafeInteger) || (x1-x0+1)*(y1-y0+1)>1_000_000) {
      throw new RangeError('Grid occupancy exceeds supported bounds');
    }
    const keys=[];
    for (let x=x0;x<=x1;x++) for (let y=y0;y<=y1;y++) keys.push(x+':'+y);
    return keys;
  }

  #store(box, keys) {
    const {id}=box;
    this.#entries.set(id,{box:{...box},keys});
    for (const key of keys) {
      if (!this.#cells.has(key)) this.#cells.set(key,new Set());
      this.#cells.get(key).add(id);
    }
  }

  insert(box) {
    if (typeof box?.id!=='string' || !box.id || this.#entries.has(box.id)) throw new Error('Invalid or duplicate grid ID');
    this.#store(box,this.#keys(box));
  }

  remove(id) {
    const entry=this.#entries.get(id);
    if (!entry) return false;
    for (const key of entry.keys) {
      const cell=this.#cells.get(key);
      cell.delete(id);
      if (!cell.size) this.#cells.delete(key);
    }
    return this.#entries.delete(id);
  }

  update(box) {
    if (!this.#entries.has(box?.id)) return false;
    const keys=this.#keys(box);
    this.remove(box.id);
    this.#store(box,keys);
    return true;
  }

  query(bounds) {
    const ids=new Set();
    for (const key of this.#keys(bounds,EPS)) {
      for (const id of this.#cells.get(key)??[]) ids.add(id);
    }
    return [...ids].map(id=>this.#entries.get(id).box);
  }
}
