function requestSignal(response, timeoutMs) {
  const clientController = new AbortController()
  if (response.destroyed && !response.writableEnded) clientController.abort()
  response.once('close', () => {
    if (!response.writableEnded) clientController.abort()
  })
  return AbortSignal.any([clientController.signal, AbortSignal.timeout(timeoutMs)])
}

module.exports = { requestSignal }
