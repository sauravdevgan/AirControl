/** Local PDF copies and lightweight metadata are kept separately so opening
 * the library never loads every document into memory. Reading positions and
 * bookmarks retain their existing fingerprint-based localStorage keys. */
export type LibraryDocument = {
  key: string;
  name: string;
  total: number;
  page: number;
  size: number;
  lastOpened: number;
};

function openLibrary(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('aircontrol-pdf-library', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('documents', { keyPath: 'key' });
      request.result.createObjectStore('files');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Close other reading windows and try again.'));
  });
}

async function transact<T>(stores: string[], mode: IDBTransactionMode, run: (transaction: IDBTransaction) => IDBRequest<T>): Promise<T> {
  const db = await openLibrary();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(stores, mode);
    const request = run(transaction);
    transaction.oncomplete = () => { db.close(); resolve(request.result); };
    transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error || new Error('Local document storage is unavailable.')); };
  });
}

export function listDocuments(): Promise<LibraryDocument[]> {
  return transact(['documents'], 'readonly', transaction => transaction.objectStore('documents').getAll());
}

export function getDocumentFile(key: string): Promise<File | undefined> {
  return transact(['files'], 'readonly', transaction => transaction.objectStore('files').get(key));
}

export function saveDocument(document: LibraryDocument, file: File) {
  return transact(['documents', 'files'], 'readwrite', transaction => {
    transaction.objectStore('files').put(file, document.key);
    return transaction.objectStore('documents').put(document);
  });
}

export function updateDocumentPosition(key: string, page: number, lastOpened?: number) {
  return transact(['documents'], 'readwrite', transaction => {
    const store = transaction.objectStore('documents');
    const request = store.get(key);
    request.onsuccess = () => {
      // Never resurrect a removed library entry or overwrite its file.
      if (request.result) store.put({ ...request.result, page, ...(lastOpened === undefined ? {} : { lastOpened }) });
    };
    return request;
  });
}

export function removeDocument(key: string) {
  return transact(['documents', 'files'], 'readwrite', transaction => {
    transaction.objectStore('files').delete(key);
    return transaction.objectStore('documents').delete(key);
  });
}
