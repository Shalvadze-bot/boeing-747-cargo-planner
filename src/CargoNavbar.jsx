import React from 'react';
import { Airplane, AirplaneTilt, CheckCircle, FloppyDisk, Info } from '@phosphor-icons/react';
import { AIRCRAFT_MODEL } from './aircraft-profile.mjs';
import './cargo-navbar.css';

const syncLabels = {
  draft: 'Taslak · Bu cihazda',
  saved: import.meta.env?.BASE_URL === '/boeing-747-cargo-planner/' ? 'Bu tarayıcıya kaydedildi' : 'Buluta kaydedildi',
  saving: 'Buluta kaydediliyor…',
  conflict: 'Başka cihazda güncellendi',
  error: 'Kayıt hatası',
};

export function CargoNavbar({ listPage = false, projectName, syncState, viewOnly, busy,
  onHome, onProjects, onSave }) {
  const StatusIcon = syncState === 'saved' && !viewOnly ? CheckCircle : Info;
  return <header className="cargo-nav">
    <nav className="cargo-nav-layout" aria-label="Cargo Planner">
      <div className="cargo-nav-brand">
        <button type="button" className="cargo-nav-logo" disabled={busy} onClick={onHome} aria-label="Ana sayfaya dön">
          <AirplaneTilt aria-hidden="true" size={25} weight="fill"/>
        </button>
        <div className="cargo-nav-identity">
          <div role={listPage ? undefined : 'heading'} aria-level={listPage ? undefined : 1}>
            <button type="button" className="cargo-nav-title" disabled={busy} onClick={onHome}>Yükleme Planlayıcısı</button>
          </div>
          <button type="button" className="cargo-nav-model" disabled={busy} onClick={onHome}>
            <Airplane aria-hidden="true" size={19}/> {AIRCRAFT_MODEL}
          </button>
        </div>
      </div>
      <div className="cargo-nav-context">
        <small>{listPage ? 'KAYITLI PLANLAR' : 'AÇIK YÜK LİSTESİ'}</small>
        <strong title={listPage ? undefined : projectName}>{listPage ? 'Yük listesi' : (projectName || 'Taslak')}</strong>
      </div>
      <div className="cargo-nav-actions">
        {!listPage && <span className={'cargo-nav-status' + (syncState === 'saved' && !viewOnly ? ' is-saved' : '')} role="status">
          <StatusIcon aria-hidden="true" weight="fill" size={19}/>
          {viewOnly ? 'Görüntüleme erişimi' : (syncLabels[syncState] || syncLabels.error)}
        </span>}
        {listPage
          ? <button type="button" className="cargo-nav-primary" disabled={busy} onClick={onHome}>Ana sayfaya dön</button>
          : <>
            <button type="button" onClick={onProjects}>Yük listesi</button>
            {!viewOnly && <button type="button" className="cargo-nav-primary" onClick={onSave}>
              <FloppyDisk aria-hidden="true" size={17}/> Kaydet
            </button>}
          </>}
      </div>
    </nav>
  </header>;
}
