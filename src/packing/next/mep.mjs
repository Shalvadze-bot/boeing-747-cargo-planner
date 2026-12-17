// P11. Maximal empty orthotopes, exact empty support surfaces and projected
// extreme points. Coordinates use the same cm / global Y frame as P03.
import {PMC,contourHeight} from '../../pmc-engine.mjs';
import {contourWidthAtHeight} from '../../pmc-right-contour.mjs';
import {subtract} from '../p04/search.mjs';
import {EPS,cover,round} from './spatial.mjs';

export function boundary(index) {
  const y=index*PMC.length;
  return {x0:PMC.margin,x1:PMC.width-PMC.margin,y0:y+PMC.margin,y1:y+PMC.length-PMC.margin,
    z0:0,z1:PMC.maxHeight};
}
const contains=(a,b)=>a.x0<=b.x0+EPS&&a.x1>=b.x1-EPS&&a.y0<=b.y0+EPS&&a.y1>=b.y1-EPS&&
  a.z0<=b.z0+EPS&&a.z1>=b.z1-EPS;
const volume=s=>(s.x1-s.x0)*(s.y1-s.y0)*(s.z1-s.z0);

// The six residual slabs overlap on purpose. They are candidate spaces,
// never added to obtain area, volume or a support fraction.
export function cutSpaces(spaces,b,cap=Infinity) {
  const sides=[['x',b.x,b.x+b.w],['y',b.y,b.y+b.l],['z',b.z,b.z+b.h]];
  const parts=[];
  for(const s of spaces) {
    if(sides.some(([a,lo,hi])=>s[a+'0']>=hi-EPS||s[a+'1']<=lo+EPS)) {
      parts.push(s);
      continue;
    }
    for(const [a,lo,hi] of sides) {
      if(lo>s[a+'0']+EPS)parts.push({...s,[a+'1']:lo});
      if(hi<s[a+'1']-EPS)parts.push({...s,[a+'0']:hi});
    }
  }
  const out=[];
  for(const p of parts.sort((a,b)=>volume(b)-volume(a))) {
    if(!out.some(s=>contains(s,p)))out.push(p);
    if(out.length>=cap)break; // only prunes options, never adds free space
  }
  return out;
}

export function supportSurfaces(bounds,tops) {
  if(!tops.length)return [];
  const {x0,x1,y0,y1}=bounds;
  const region={x:x0,y:y0,w:x1-x0,l:y1-y0};
  const {missing}=cover(region,tops,{gaps:true});
  // Complement of the complement gives maximal coplanar support rectangles.
  // A box may be supported by several cartons; a hidden internal gap survives.
  return missing.reduce(subtract,[{x0,x1,y0,y1}]);
}

export function roofRange(top,mirrored=false) {
  if(!Number.isFinite(top)||top<0||top>PMC.maxHeight+EPS)return null;
  const outer=Math.min(PMC.width-PMC.margin,contourWidthAtHeight(top));
  return mirrored?{left:PMC.width-outer,right:PMC.width-PMC.margin}:
    {left:PMC.margin,right:outer};
}

export function* planes(deck,stack) {
  for(const s of deck.spaces) {
    if(s.z0<EPS) {
      yield {...s,z:0};
      continue;
    }
    if(!stack)continue;
    const z=round(s.z0);
    const surface=deck.tops.get(z);
    if(!surface)continue;
    if(!surface.rects)surface.rects=supportSurfaces(deck.boundary,surface.boxes);
    for(const r of surface.rects) {
      const x0=Math.max(s.x0,r.x0),x1=Math.min(s.x1,r.x1);
      const y0=Math.max(s.y0,r.y0),y1=Math.min(s.y1,r.y1);
      if(x1>x0+EPS&&y1>y0+EPS)yield {x0,x1,y0,y1,z,z1:s.z1};
    }
  }
}

// Contact on the usable footprint is a packing preference only. Project the
// curve at the final top, and (optionally) the top of a future layer. Check
// every projected point again on the exact pinned 500-point curve.
export function* points(s,face,mirrored,lookAhead=0) {
  const {w,l,h}=face;
  const top=s.z+h;
  if(top>s.z1+EPS||w>s.x1-s.x0+EPS||l>s.y1-s.y0+EPS)return;
  const range=roofRange(top,mirrored);
  if(!range)return;
  const xa=Math.max(s.x0,range.left),xb=Math.min(s.x1,range.right)-w;
  const ya=s.y0,yb=s.y1-l;
  if(xa>xb+EPS||ya>yb+EPS)return;
  const xs=mirrored?[xb,xa]:[xa,xb];
  if(lookAhead>0) {
    const next=roofRange(top+lookAhead,mirrored);
    if(next)xs.push(mirrored?next.left:next.right-w);
    xs.push(mirrored?PMC.width-PMC.shoulderX:PMC.shoulderX-w);
  }
  for(const x of new Set(xs)) {
    if(x<xa-EPS||x>xb+EPS||top>contourHeight(mirrored?x:x+w,mirrored)+EPS)continue;
    for(const y of new Set([ya,yb]))yield {...face,x,y,z:s.z};
  }
}
