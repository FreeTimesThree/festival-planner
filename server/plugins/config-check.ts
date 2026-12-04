import { readAuthConfig } from '../utils/auth-config';

// A bad configuration stops the start instead of failing on the first request.
export default defineNitroPlugin(() => {
  readAuthConfig(process.env);
});
