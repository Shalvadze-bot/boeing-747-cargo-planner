import { Eye } from '@phosphor-icons/react';
import React, { useState } from 'react';

export function ProjectActivity({ requestMembers }) {
  const [showMembers, setShowMembers] = useState(false);
  const [members, setMembers] = useState(null);
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function loadMembers(action, target) {
    setBusy(true);
    setError('');
    try {
      const result = await requestMembers(action, target);
      setMembers(result.members);
      if (action === 'grant') setEmail('');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="project-activity" aria-label="Görüntüleme erişimi">
      <button className="text-btn project-share-toggle" type="button" aria-expanded={showMembers} onClick={() => {
        setShowMembers(!showMembers);
        if (!showMembers && !busy) void loadMembers();
      }}><Eye size={17} aria-hidden="true"/>Görüntüleme erişimi</button>
      {showMembers && <div className="project-share-panel">
        <p>Site’a erişimi olan bir ChatGPT hesabına bu yük listesini görüntüleme izni ver.</p>
        <form onSubmit={event => {
          event.preventDefault();
          if (!busy && email.trim()) void loadMembers('grant', email.trim());
        }}>
          <label>Hesap e-postası<input type="email" maxLength={254} required value={email}
            onChange={event => setEmail(event.target.value)}/></label>
          <button type="submit" className="outline amber" disabled={busy || !email.trim()}>Erişim ver</button>
        </form>
        {error && <p className="cloud-error" role="alert">{error}</p>}
        {members === null && busy && <p>Liste yükleniyor.</p>}
        {members?.length > 0 && <ul className="project-viewer-list">{members.map(member => <li key={member}>
          <span>{member}</span><button type="button" className="text-btn" disabled={busy}
            aria-label={member + ' görüntüleme erişimini kaldır'} onClick={() => loadMembers('revoke', member)}>Kaldır</button>
        </li>)}</ul>}
      </div>}
  </section>;
}
