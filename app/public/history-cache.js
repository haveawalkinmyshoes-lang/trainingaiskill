function encode(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decode(text) {
  return Uint8Array.from(atob(text), character=>character.charCodeAt(0));
}

export async function makeHistoryCache(profile,secret) {
  if (!profile || !secret || !globalThis.crypto?.subtle) return null;
  const prefix = 'nt-history-v1:'+profile+':';
  const key = await crypto.subtle.importKey('raw',decode(secret.replaceAll('-','+').replaceAll('_','/')), 'AES-GCM',false,['encrypt','decrypt']);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  async function get(id) {
    const storageKey = prefix+id;
    try {
      const {iv,data} = JSON.parse(localStorage.getItem(storageKey));
      const clear = await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv),additionalData:encoder.encode(storageKey)},key,decode(data));
      return JSON.parse(decoder.decode(clear));
    } catch { return null; }
  }

  async function save(entry) {
    const storageKey = prefix+entry.id;
    try {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const clear = encoder.encode(JSON.stringify(entry));
      const data = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(storageKey)},key,clear);
      localStorage.setItem(storageKey,JSON.stringify({iv:encode(iv),data:encode(new Uint8Array(data))}));
    } catch {
      // The server copy remains available if browser storage is disabled or full.
    }
  }

  async function list() {
    try {
      const ids = Object.keys(localStorage).filter(name=>name.startsWith(prefix)).map(name=>name.slice(prefix.length));
      return (await Promise.all(ids.map(get))).filter(Boolean);
    } catch { return []; }
  }

  return {get,save,list};
}
