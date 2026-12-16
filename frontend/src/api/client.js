import { handleRequest } from './firestoreApi';

function withParams(path, config = {}) {
  const params = { ...(config.params || {}) };
  const search = String(path).split('?')[1];
  if (search) {
    new URLSearchParams(search).forEach((value, key) => {
      params[key] = value;
    });
  }
  return params;
}

async function request(method, path, body, config = {}) {
  try {
    const data = await handleRequest(method, path.split('?')[0], body, withParams(path, config));
    if (config.responseType === 'blob') {
      const text = typeof data === 'string' ? data : JSON.stringify(data);
      const type = config.params?.format === 'xls' ? 'application/vnd.ms-excel' : 'text/csv;charset=utf-8';
      return { data: new Blob([text], { type }) };
    }
    return { data };
  } catch (error) {
    if (error.status === 401) {
      window.dispatchEvent(new Event('hafisco-unauthorized'));
    }
    throw new Error(error.message || 'Request failed');
  }
}

const api = {
  get: (path, config) => request('GET', path, undefined, config),
  post: (path, body, config) => request('POST', path, body, config),
  put: (path, body, config) => request('PUT', path, body, config),
  delete: (path, config) => request('DELETE', path, undefined, config),
};

export default api;
