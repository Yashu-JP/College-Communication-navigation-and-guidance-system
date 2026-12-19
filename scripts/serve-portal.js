#!/usr/bin/env node
/*
 * Single localhost server for the standalone DBIT portal demo.
 *
 *   npm run demo        ->  http://localhost:4173/
 *
 * Serves only the portal entry page, its shared assets, and the portal page
 * folders. Backend files, .env, .git and node_modules are never exposed.
 * Uses only Node built-ins, so it works even without `npm install`.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

// Folder name -> page file it is allowed to serve.
const PAGES = {
  'student-login': 'StudentLogin.html',
  'admin-login': 'AdminLogin.html',
  'student-home': 'StudentHome.html',
  'clubs-directory': 'ClubsDirectory.html',
  'faculty-directory': 'FacultyDirectory.html',
  'live-recordings': 'LiveRecordings.html',
  'noticeboard': 'Noticeboard.html',
  'campus-map': 'CampusMap.html',
  'admin-panel': 'AdminPanel.html',
  'admin-clubs': 'AdminClubs.html',
  'admin-chat': 'AdminFacultyChat.html',
  'admin-recordings': 'AdminRecordings.html',
  'admin-notices': 'AdminNotices.html',
  'admin-map': 'AdminMap.html',
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const ASSET_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:js|css|json|svg|png|jpe?g|webp|ico|woff2?)$/;

function send(res, status, body, headers, headOnly) {
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  res.writeHead(status, Object.assign({
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': payload.length,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cache-Control': 'no-store',
  }, headers || {}));
  res.end(headOnly ? undefined : payload);
}

function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

function resolveRequest(rawUrl) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(rawUrl, 'http://localhost').pathname);
  } catch (err) {
    return { error: 400 };
  }

  if (pathname === '/' || pathname === '/index.html') {
    return { file: path.join(ROOT, 'index.html') };
  }
  if (pathname === '/favicon.ico') return { empty: 204 };

  // Friendly folder URLs: /admin-panel -> /admin-panel/AdminPanel.html
  const trimmed = pathname.replace(/^\/+|\/+$/g, '');
  if (PAGES[trimmed]) {
    return { redirect: '/' + trimmed + '/' + PAGES[trimmed] };
  }

  const segments = trimmed.split('/');
  if (!segments.length) return { error: 404 };

  // Nested asset paths: /assets/css/base.css, /assets/js/student/page-home.js, ...
  if (segments[0] === 'assets' && segments.length >= 2) {
    const rel = segments.slice(1);
    const dirSafe = rel.slice(0, -1).every(function (seg) { return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(seg); });
    const fileSafe = ASSET_FILE.test(rel[rel.length - 1]);
    if (!dirSafe || !fileSafe) return { error: 404 };
    const resolved = path.resolve(ROOT, 'assets', ...rel);
    if (resolved !== path.join(ROOT, 'assets') && !resolved.startsWith(path.join(ROOT, 'assets') + path.sep)) {
      return { error: 404 };
    }
    return { file: resolved };
  }

  if (segments.length !== 2) return { error: 404 };
  const [dir, file] = segments;
  if (!dir || !file || dir === '.' || dir === '..' || file === '.' || file === '..') return { error: 404 };
  if (dir.includes('\\') || file.includes('\\')) return { error: 404 };

  if (Object.prototype.hasOwnProperty.call(PAGES, dir) && PAGES[dir] === file) {
    return { file: path.join(ROOT, dir, file) };
  }
  return { error: 404 };
}

function handleRequest(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    return;
  }
  const headOnly = req.method === 'HEAD';
  const resolved = resolveRequest(req.url || '/');

  if (resolved.redirect) { redirect(res, resolved.redirect); return; }
  if (resolved.empty) {
    res.writeHead(resolved.empty, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  if (resolved.error) {
    const msg = resolved.error === 400 ? 'Bad request' : 'Not found';
    send(res, resolved.error, msg + '\nTry the portal entry page: /', {}, headOnly);
    return;
  }

  fs.readFile(resolved.file, function (err, data) {
    if (err) {
      send(res, 404, 'Not found\n', {}, headOnly);
      return;
    }
    const ext = path.extname(resolved.file).toLowerCase();
    send(res, 200, data, { 'Content-Type': MIME[ext] || 'application/octet-stream' }, headOnly);
  });
}

const requestedPort = Number(process.env.PORT) || 4173;
const host = process.env.HOST || '127.0.0.1';
const MAX_PORT_TRIES = 10;

function listen(port, triesLeft) {
  const server = http.createServer(handleRequest);
  server.once('error', function (err) {
    if (err.code === 'EADDRINUSE' && triesLeft > 0) {
      listen(port + 1, triesLeft - 1);
      return;
    }
    console.error('Could not start the portal server: ' + err.message);
    process.exitCode = 1;
  });
  server.listen(port, host, function () {
    const shownHost = host === '127.0.0.1' || host === '0.0.0.0' ? 'localhost' : host;
    console.log('');
    console.log('  DBIT Portal (Student + Faculty / Admin) is running');
    console.log('  Open: http://' + shownHost + ':' + port + '/');
    console.log('');
    console.log('  One entry page: Student tab and Faculty / Admin tab.');
    console.log('  Press Ctrl+C to stop.');
    console.log('');
  });
}

listen(requestedPort, MAX_PORT_TRIES);
