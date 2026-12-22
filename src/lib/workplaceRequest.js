// Bind the workplace once, before starting any asynchronous work. Every page
// of a read and every follow-up write keeps the same destination.
export function workplaceRequest(send, businessId) {
  if (!businessId) return send;
  return (path, options = {}) => send(path, {
    ...options,
    headers: { ...options.headers, 'x-azaman-business': businessId },
  });
}
