/** Routes: `POST /api/auth/request-code`, `POST /api/auth/verify-code` (the server sets the session cookie). */
export function useAuthApi() {
  const api = useApiClient();
  return {
    requestCode: (address: string) => api.post<{ ok: true }>('/api/auth/request-code', { address }),
    verifyCode: (address: string, code: string) => api.post<{ ok: true }>('/api/auth/verify-code', { address, code }),
  };
}
