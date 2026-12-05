import React from 'react';
import { CHECK_LABELS } from './geometry/validation-report.mjs';

const labels = { PASS:'Geçti', FAIL:'İhlal var', UNKNOWN:'Belirsiz' };

export default function PmcGeometryReview({review,stale}) {
  if (!review) return null;
  const {checks,counts,profile}=review;
  const knownViolation=Object.entries(checks).some(([key,check])=>key!=='completeness'&&check.status==='FAIL');
  const state=stale?'Güncel değil':knownViolation?'İhlal var':
    checks.completeness.status!=='PASS'?'Yerleşim eksik':'Araştırma sonucu';
  return <details className="pmc-geometry-review" data-geometry-review>
    <summary>Geometri kontrolü · {state}</summary>
    <p>{profile?.id ?? 'Bilinmeyen profil'} · r{profile?.revision ?? '—'} ·
      {' '}{counts.placed}/{counts.requested} yerleşen · {counts.held} izin bekleyen</p>
    <p><strong>Gerçek TC-MCZ konturu ve operasyonel uygunluk doğrulanmadı.</strong></p>
    <dl>{Object.entries(checks).map(([key,check])=><div key={key}>
      <dt>{CHECK_LABELS[key]}</dt>
      <dd>{key==='longScenario'&&review.scenario==='STANDARD'?'Uygulanmaz':key==='freshness'&&stale?'Güncel değil':key==='completeness'&&check.status==='FAIL'?'Eksik':labels[check.status]}</dd>
    </div>)}</dl>
    <ul>{Object.entries(checks).flatMap(([key,check])=>{
      const issues=check.issues.filter(issue=>issue.status==='FAIL' || issue.code==='EDGE_INTRUSION' || issue.code==='ADJACENT_OCCUPANCY' || issue.code==='RR_HEIGHT_CONFLICT' || issue.code==='ORIENTATION_UNKNOWN');
      return issues.slice(0,20).map((issue,index)=><li key={key+'-'+index}>{issue.id?issue.id+' · ':''}{issue.message}</li>);
    })}</ul>
  </details>;
}
