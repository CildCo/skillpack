import { createServer } from 'node:http';

export async function startRegistryServer(body: string, etag = '"v1"') {
  const server = createServer((request, response) => {
    if (request.headers['if-none-match'] === etag) {
      response.writeHead(304);
      response.end();
      return;
    }
    response.writeHead(200, {
      'content-type': 'application/json',
      etag,
    });
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  return {
    url: `http://127.0.0.1:${address.port}/index.json`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
