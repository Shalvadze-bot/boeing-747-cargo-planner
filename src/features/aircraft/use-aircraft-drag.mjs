import { useRef } from 'react';

export function useAircraftDrag({ mutationsBlocked, setHover, move }) {
  const dragRef=useRef(null),suppressClick=useRef(false);
  function beginDrag(e,id){if(mutationsBlocked||e.pointerType==='touch'||e.button!==0)return;dragRef.current={id,x:e.clientX,y:e.clientY,moved:false};e.currentTarget.setPointerCapture(e.pointerId);}
  function dragMove(e){const d=dragRef.current;if(!d)return;if(Math.hypot(e.clientX-d.x,e.clientY-d.y)>6)d.moved=true;if(d.moved){const el=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-slot]');setHover(el?.dataset.slot||null);}}
  function endDrag(e){const d=dragRef.current;dragRef.current=null;setHover(null);if(d?.moved){suppressClick.current=true;const el=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-slot]');if(el)move(d.id,el.dataset.slot);}}
  return { dragRef, suppressClick, beginDrag, dragMove, endDrag };
}
