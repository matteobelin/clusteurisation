/** Calls the API. Never throws: returns { ok, status, data }, with data.error when it failed. */
export async function api(method, path, body) {
  try {
    const res = await fetch(`/api/${path}`, {
      method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body && JSON.stringify(body),
    })
    const data = res.status === 204 ? null : await res.json()
    return { ok: res.ok, status: res.status, data }
  } catch {
    return { ok: false, status: 0, data: { error: 'unreachable' } }
  }
}
