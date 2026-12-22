const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const HOST = '127.0.0.1';
const PORT = Number(process.env.MOTOPECAS_PORT || 4173);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error('MOTOPECAS_PORT inválida. Use um número entre 1 e 65535.');
  process.exit(1);
}
const PAGE = path.join(__dirname, 'index.html');

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, `http://${HOST}:${PORT}`).pathname;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end('Method not allowed');
    return;
  }
  if (pathname === '/favicon.ico') {
    res.writeHead(204).end();
    return;
  }
  if (pathname !== '/' && pathname !== '/index.html') {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Não encontrado');
    return;
  }
  fs.readFile(PAGE, (error, data) => {
    if (error) {
      console.error('Não foi possível abrir index.html:', error.message);
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Erro ao abrir a aplicação.');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    });
    if (req.method === 'HEAD') res.end();
    else res.end(data);
  });
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`A porta ${PORT} já está em uso. Feche a outra janela do servidor Motopeças Display e tente novamente.`);
  } else {
    console.error('Erro ao iniciar o servidor local:', error.message);
  }
  process.exitCode = 1;
});

server.on('clientError', (error, socket) => {
  console.warn('Conexão local encerrada antes de completar a requisição:', error.message);
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\\r\\n\\r\\n');
});

server.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}/`;
  console.log('Motopeças Display está rodando localmente.');
  console.log(`Endereço: ${url}`);
  console.log('Mantenha esta janela aberta enquanto usa o sistema. Feche-a para encerrar.');
  if (process.platform === 'win32' && process.env.MOTOPECAS_NO_BROWSER !== '1') {
    const opener = spawn('cmd.exe', ['/d', '/s', '/c', 'start', '""', url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    opener.unref();
  }
});