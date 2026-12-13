import axios, { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import i18n from '@/i18n';
import { STORAGE_KEYS } from '@/constants/storage';
import { deviceTimezone } from '@/utils/timezone';
import { acceptRenewedAuthToken, getStoredAuthToken } from '@/utils/auth-session';

// API base URL - defaults to relative path for containerized deployments
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api/v1';

// Create axios instance with default configuration
const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000, // 30 seconds
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor - add JWT token and encryption key to requests
apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    config.headers['X-Device-Timezone'] = deviceTimezone();
    // Add JWT token from localStorage or sessionStorage
    const token = getStoredAuthToken();
    if (token && config.headers && !config.headers.Authorization) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    // Add encryption session token to X-Encryption-Session header
    const sessionToken = sessionStorage.getItem(STORAGE_KEYS.ENCRYPTION_SESSION);

    if (sessionToken && config.headers && !config.headers['X-Encryption-Session']) {
      config.headers['X-Encryption-Session'] = sessionToken;
    }

    // Add Accept-Language header for backend localization (REQ-3.6.1)
    if (config.headers) {
      config.headers['Accept-Language'] = i18n.language ?? 'en';
    }

    return config;
  },
  (error: AxiosError) => {
    return Promise.reject(error);
  }
);

function acceptRenewal(response: AxiosResponse): void {
  const renewedToken: unknown = response.headers?.['x-auth-token'];
  if (typeof renewedToken !== 'string') return;
  const authorization: unknown = response.config.headers.Authorization;
  if (typeof authorization === 'string' && authorization.startsWith('Bearer ')) {
    acceptRenewedAuthToken(authorization.slice(7).trim(), renewedToken);
  }
}

// Response interceptor - renew active sessions and handle errors globally
apiClient.interceptors.response.use(
  response => {
    acceptRenewal(response);
    return response;
  },
  (error: AxiosError) => {
    // A provider setup request can contain a bank login or a one-time token.
    const logError =
      import.meta.env.MODE !== 'test' && !error.config?.url?.startsWith('/bank-connections');
    if (error.response) {
      // Server responded with error status
      const status = error.response.status;
      // Validation/permission errors still represent authenticated activity.
      // A rejected authentication or encryption session must never be renewed locally.
      if (status !== 401) acceptRenewal(error.response);

      if (status === 401) {
        // Unauthorized - clear token and redirect to login.
        // IMPORTANT: Do NOT redirect when the 401 comes from the login endpoint
        // itself (wrong credentials) — let the component handle that error.
        const isLoginRequest = error.config?.url?.includes('/auth/login');
        // Profile password errors stay in the form. A Bearer challenge means the
        // session itself is invalid, even when the request was a profile update.
        const isProfileUpdate =
          error.config?.url?.includes('/auth/profile') &&
          error.config?.method === 'put' &&
          !error.response.headers?.['www-authenticate'];
        if (!isLoginRequest && !isProfileUpdate) {
          // An authenticated request was rejected (expired/invalid token).
          // Clear stale tokens and send the user back to login.
          try {
            localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
            localStorage.removeItem(STORAGE_KEYS.AUTH_USER);
            sessionStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
            sessionStorage.removeItem(STORAGE_KEYS.AUTH_USER);
            sessionStorage.removeItem(STORAGE_KEYS.ENCRYPTION_SESSION);
            sessionStorage.removeItem(STORAGE_KEYS.ENCRYPTION_ENABLED);
            sessionStorage.removeItem(STORAGE_KEYS.SESSION_START_TIME);
          } catch (e) {
            // ignore storage errors
          }

          // Use full redirect to ensure React state is cleared; keep simple to avoid
          // depending on router internals inside this module.
          window.location.href = '/login';
        }
        // If it IS a login request or a profile update with wrong password,
        // fall through and let the rejection propagate to the calling component.
      } else if (status === 403) {
        // Forbidden — silent in tests to keep vitest output minimal
        if (logError) {
          console.error('Access forbidden:', error.response.data);
        }
      } else if (status >= 500) {
        // Server error — silent in tests to keep vitest output minimal
        if (logError) {
          console.error('Server error:', error.response.data);
        }
      }
    } else if (error.request) {
      // Request was made but no response received — silent in tests (MSW)
      if (logError) {
        console.error('No response from server:', error.request);
      }
    } else {
      // Something else happened — silent in tests
      if (logError) {
        console.error('Request error:', error.message);
      }
    }

    return Promise.reject(error);
  }
);

export default apiClient;
