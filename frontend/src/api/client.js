import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000/api',
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('hafisco_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (
      error.response?.status === 401 &&
      !String(error.config?.url || '').includes('/auth/login')
    ) {
      localStorage.removeItem('hafisco_token');
      localStorage.removeItem('hafisco_user');
      window.dispatchEvent(new Event('hafisco-unauthorized'));
    }
    const message =
      error.response?.data?.error ||
      error.response?.data?.details?.[0]?.message ||
      error.message ||
      'Request failed';
    return Promise.reject(new Error(message));
  }
);

export default api;
