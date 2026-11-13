import { defineEventHandler } from 'h3'
import { UnauthenticatedError } from '#modules/identity'
import { classifyPath } from '../utils/api-path'
import { getAppRuntime } from '../utils/app-deps'
import { observeProxySetup } from '../utils/client-ip'
import { respondError } from '../utils/respond-error'
import { loadAuth } from '../utils/session-auth'

/** Default deny for `/api/**` except `/api/auth/**`; other paths only get the session looked up. */
export default defineEventHandler(async (event) => {
  try {
    const runtime = getAppRuntime()
    observeProxySetup(runtime.proxyWatch, event)
    const auth = await loadAuth(event, runtime)
    const { api, publicApi } = classifyPath(event.path)
    if (api && !publicApi && !auth) throw new UnauthenticatedError()
  }
  catch (err) {
    return respondError(event, err)
  }
})
