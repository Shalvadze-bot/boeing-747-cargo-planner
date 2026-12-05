import { NUMERICAL_EPS_MM } from '../geometry/pmc-geometry.mjs';

const EPS = NUMERICAL_EPS_MM;
export const rectArea = rect => (rect.x1-rect.x0)*(rect.y1-rect.y0);
export const boxRect = box => ({x0:box.x,y0:box.y,x1:box.x+box.w,y1:box.y+box.l});
const rectangleOrder = (a,b) => a.y0-b.y0 || a.x0-b.x0 || a.y1-b.y1 || a.x1-b.x1;
const contains = (outer,inner) =>
  outer.x0<=inner.x0+EPS && outer.y0<=inner.y0+EPS &&
  outer.x1>=inner.x1-EPS && outer.y1>=inner.y1-EPS;
const positive = rect => rect.x1-rect.x0>EPS && rect.y1-rect.y0>EPS;

export function usableFootprint(deck) {
  const {width,length}=deck.nominalMm.value;
  const edge=deck.edgeMm.value;
  return {x0:edge,y0:edge,x1:width-edge,y1:length-edge};
}

export function pruneRectangles(rectangles) {
  const ordered=rectangles.filter(positive).sort((a,b)=>rectArea(b)-rectArea(a)||rectangleOrder(a,b));
  const retained=[];
  for (const rect of ordered) if (!retained.some(outer=>contains(outer,rect))) retained.push(rect);
  return retained.sort(rectangleOrder);
}

/** Subtract from every rectangle, not just the rectangle used to find the berth.
 * The four covers share corner regions. Pruning removes only contained spaces.
 */
export function subtractRectangle(rectangles, occupied) {
  const remaining=[];
  for (const rect of rectangles) {
    const x0=Math.max(rect.x0,occupied.x0), x1=Math.min(rect.x1,occupied.x1);
    const y0=Math.max(rect.y0,occupied.y0), y1=Math.min(rect.y1,occupied.y1);
    if (x1-x0<=EPS || y1-y0<=EPS) {
      remaining.push(rect);
      continue;
    }
    remaining.push({...rect,x1:x0},{...rect,x0:x1},{...rect,y1:y0},{...rect,y0:y1});
  }
  return pruneRectangles(remaining);
}

/** Union in a sweep of X strips with merged Y intervals. */
export function rectangleUnionArea(rectangles) {
  const xs=[...new Set(rectangles.flatMap(rect=>[rect.x0,rect.x1]))].sort((a,b)=>a-b);
  let union=0;
  for (let i=1;i<xs.length;i++) {
    const x0=xs[i-1], x1=xs[i];
    const intervals=rectangles.filter(rect=>rect.x0<=x0 && rect.x1>=x1).sort((a,b)=>a.y0-b.y0);
    let end=-Infinity, covered=0;
    for (const {y0,y1} of intervals) {
      covered+=Math.max(0,y1-Math.max(end,y0));
      end=Math.max(end,y1);
    }
    union+=(x1-x0)*covered;
  }
  return union;
}
