import React, {lazy, Suspense} from 'react';

// The PMC view and the list picker need no WebGL aircraft dependencies.
const Scene = lazy(() => import('./AircraftScene.jsx').catch(() => ({
  default: function Unavailable({onTopView}) {
    return <div className="aircraft-stage"><div role="alert">
      <p>3D uçak görünümü yüklenemedi. (CP-04)</p>
      {onTopView && <button type="button" onClick={onTopView}>Üstten görünüme geç</button>}
    </div></div>;
  },
})));

export default function DeferredAircraftScene(props) {
  return <Suspense fallback={<div className="aircraft-stage" role="status">3D uçak görünümü yükleniyor…</div>}>
    <Scene {...props}/>
  </Suspense>;
}
