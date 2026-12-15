// Static GitHub Pages has no Sites identity or project API.
let connection;
function openDB() {
  if (!connection) connection = new Promise((resolve, reject) => {
    const req = indexedDB.open('cargo-pages-projects-v1', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('projects', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new Error('Tarayıcı kayıtlarına erişilemedi.'));
  });
  return connection;
}

export async function pagesRequest(path, {method = 'GET', body = {}, signal} = {}) {
  const db = await openDB();
  signal?.throwIfAborted();
  const [id, query] = path.slice(1).split('?');
  const fields = body.packed ? (await import('./persistence/compact-json.mjs')).expandJson(body.packed) : body;
  const read = method === 'GET' || query === 'presence';
  return new Promise((resolve, reject) => {
    const tx = db.transaction('projects', read ? 'readonly' : 'readwrite');
    const store = tx.objectStore('projects');
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(new Error('Tarayıcı kaydı tamamlanamadı. Boş alanı kontrol edin.'));
    const fail = (status, message) => {
      reject(Object.assign(new Error(message), {status}));
      tx.abort();
    };
    if (!id && read) {
      const req = store.getAll();
      req.onsuccess = () => {
        const projects = req.result.map(({payload, ...meta}) => meta);
        projects.sort((a,b) => b.updated_at.localeCompare(a.updated_at));
        result = { projects };
      };
      return;
    }
    if (!id && method === 'POST' && fields.payload && fields.name) {
      const now = new Date().toISOString();
      result = {id:fields.sharedId ?? crypto.randomUUID(), name:fields.name, payload:fields.payload,
        created_at:now, updated_at:now, can_edit:true};
      store.add(result);
      return;
    }
    if (!id) return fail(400,'Liste kaydedilemedi.');
    const req = store.get(id);
    req.onsuccess = () => {
      const current = req.result;
      if (!current) return fail(404,'Liste bulunamadı.');
      if (read) { result = current; return; }
      if (method === 'DELETE') { store.delete(id); result = {id}; return; }
      if (method !== 'PATCH' || !(fields.name || fields.payload)) return fail(400,'Geçersiz işlem.');
      if (fields.payload && fields.expected !== current.updated_at)
        return fail(409,'Liste başka bir sekmede güncellendi.');
      const updated_at = new Date(Math.max(Date.now(), Date.parse(current.updated_at)+1)).toISOString();
      result = {...current, updated_at, name:fields.name ?? current.name, payload:fields.payload ?? current.payload};
      store.put(result);
    };
  });
}
