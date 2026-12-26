<?php
// SPDX-License-Identifier: MIT
//
// mdview/proxy.php - hardened same-origin relay for drag-drop URLs.
//
// Security posture (PHP 8.3+ compatible, built-in curl extension):
// - Same-origin only: no Access-Control-Allow-Origin wildcard header.
// - GET requests only.
// - http/https schemes only, standard ports (80/443), no embedded credentials.
// - DNS resolution + strict private/reserved IP blocking (SSRF protection)
//   enforced on the initial URL and on every redirect hop, with CURLOPT_RESOLVE
//   pinning to prevent DNS rebinding.
// - Streamed 5 MB cap via CURLOPT_WRITEFUNCTION so oversized responses abort
//   immediately without exhausting PHP-FPM memory.
// - 5s connect timeout, 10s total timeout, max 5 redirects.

header('Content-Type: text/plain; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
  http_response_code(405);
  echo 'only GET requests are allowed';
  exit;
}

$url = trim((string)($_GET['url'] ?? ''));
if ($url === '') {
  http_response_code(400);
  echo 'missing url parameter';
  exit;
}

if (!function_exists('curl_init')) {
  http_response_code(500);
  echo 'curl extension is not available on this server';
  exit;
}

const MDVIEW_PROXY_MAX_BYTES = 5 * 1024 * 1024;
const MDVIEW_PROXY_MAX_REDIRECTS = 5;

function fail_proxy(int $status, string $message): never {
  http_response_code($status);
  echo $message;
  exit;
}

function is_public_ip(string $ip): bool {
  return filter_var(
    $ip,
    FILTER_VALIDATE_IP,
    FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE
  ) !== false;
}

/**
 * Validates URL syntax/scheme/port and resolves a verified public IP to pin.
 * Returns ['url' => string, 'host' => string, 'port' => int, 'ip' => string].
 */
function validate_and_resolve_url(string $rawUrl): array {
  $parts = parse_url($rawUrl);
  if (!$parts || empty($parts['scheme']) || empty($parts['host'])) {
    fail_proxy(400, 'invalid url');
  }

  $scheme = strtolower($parts['scheme']);
  if ($scheme !== 'http' && $scheme !== 'https') {
    fail_proxy(400, 'only http and https URLs are accepted');
  }

  if (isset($parts['user']) || isset($parts['pass'])) {
    fail_proxy(400, 'credentials in URLs are not allowed');
  }

  $defaultPort = $scheme === 'https' ? 443 : 80;
  $port = isset($parts['port']) ? (int)$parts['port'] : $defaultPort;
  if ($port !== 80 && $port !== 443) {
    fail_proxy(400, 'only standard HTTP/HTTPS ports (80 and 443) are allowed');
  }

  $host = trim($parts['host'], '[]');
  $hostLower = strtolower($host);
  if ($hostLower === '' || $hostLower === 'localhost' || str_ends_with($hostLower, '.localhost')) {
    fail_proxy(403, 'private or internal addresses are not allowed');
  }

  // Direct IP literal
  if (filter_var($host, FILTER_VALIDATE_IP) !== false) {
    if (!is_public_ip($host)) {
      fail_proxy(403, 'private or internal addresses are not allowed');
    }
    return ['url' => $rawUrl, 'host' => $host, 'port' => $port, 'ip' => $host];
  }

  // Hostname DNS resolution: reject if ANY resolved record is non-public,
  // and pin the first verified public IP for cURL to connect to.
  $ips = [];
  $aRecords = @dns_get_record($host, DNS_A);
  if (is_array($aRecords)) {
    foreach ($aRecords as $rec) {
      if (!empty($rec['ip'])) {
        $ips[] = $rec['ip'];
      }
    }
  }
  $aaaaRecords = @dns_get_record($host, DNS_AAAA);
  if (is_array($aaaaRecords)) {
    foreach ($aaaaRecords as $rec) {
      if (!empty($rec['ipv6'])) {
        $ips[] = $rec['ipv6'];
      }
    }
  }

  if (count($ips) === 0) {
    fail_proxy(502, 'upstream host could not be resolved');
  }

  foreach ($ips as $ip) {
    if (!is_public_ip($ip)) {
      fail_proxy(403, 'private or internal addresses are not allowed');
    }
  }

  return ['url' => $rawUrl, 'host' => $host, 'port' => $port, 'ip' => $ips[0]];
}

function resolve_redirect_url(string $baseUrl, string $location): string {
  $location = trim($location);
  if ($location === '') {
    fail_proxy(502, 'empty redirect location');
  }
  if (preg_match('#^https?://#i', $location)) {
    return $location;
  }
  $base = parse_url($baseUrl);
  if (!$base || empty($base['scheme']) || empty($base['host'])) {
    fail_proxy(502, 'invalid redirect base');
  }
  $origin = $base['scheme'] . '://' . $base['host']
    . (isset($base['port']) ? ':' . $base['port'] : '');
  if (str_starts_with($location, '//')) {
    return $base['scheme'] . ':' . $location;
  }
  if (str_starts_with($location, '/')) {
    return $origin . $location;
  }
  $path = $base['path'] ?? '/';
  $dir = preg_replace('#/[^/]*$#', '/', $path);
  return $origin . $dir . $location;
}

$currentUrl = $url;
$redirects = 0;

while (true) {
  $target = validate_and_resolve_url($currentUrl);

  $body = '';
  $tooLarge = false;
  $redirectLocation = null;

  $ch = curl_init($target['url']);
  if ($ch === false) {
    fail_proxy(502, 'upstream fetch failed');
  }

  $resolveIp = str_contains($target['ip'], ':') ? '[' . $target['ip'] . ']' : $target['ip'];
  $resolvePin = $target['host'] . ':' . $target['port'] . ':' . $resolveIp;
  $opts = [
    CURLOPT_RETURNTRANSFER => false,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_TIMEOUT => 10,
    CURLOPT_USERAGENT => 'mdview-proxy',
    CURLOPT_HTTPHEADER => ['Accept: text/markdown, text/plain, */*;q=0.1'],
    CURLOPT_RESOLVE => [$resolvePin],
    CURLOPT_SSL_VERIFYPEER => true,
    CURLOPT_SSL_VERIFYHOST => 2,
    CURLOPT_HEADERFUNCTION => static function ($chHandle, string $headerLine) use (&$redirectLocation): int {
      if (stripos($headerLine, 'Location:') === 0) {
        $redirectLocation = trim(substr($headerLine, 9));
      }
      return strlen($headerLine);
    },
    CURLOPT_WRITEFUNCTION => static function ($chHandle, string $chunk) use (&$body, &$tooLarge): int {
      $len = strlen($chunk);
      if (strlen($body) + $len > MDVIEW_PROXY_MAX_BYTES) {
        $tooLarge = true;
        return 0; // Abort transfer immediately
      }
      $body .= $chunk;
      return $len;
    },
  ];

  if (defined('CURLOPT_PROTOCOLS_STR')) {
    $opts[CURLOPT_PROTOCOLS_STR] = 'http,https';
  } elseif (defined('CURLOPT_PROTOCOLS')) {
    $opts[CURLOPT_PROTOCOLS] = CURLPROTO_HTTP | CURLPROTO_HTTPS;
  }

  curl_setopt_array($ch, $opts);
  $ok = curl_exec($ch);
  $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
  curl_close($ch);

  if ($tooLarge) {
    fail_proxy(413, 'upstream response exceeds 5 MB cap');
  }

  if ($ok === false && $status === 0) {
    fail_proxy(502, 'upstream fetch failed');
  }

  if (in_array($status, [301, 302, 303, 307, 308], true) && $redirectLocation !== null) {
    $redirects++;
    if ($redirects > MDVIEW_PROXY_MAX_REDIRECTS) {
      fail_proxy(502, 'too many redirects');
    }
    $currentUrl = resolve_redirect_url($target['url'], $redirectLocation);
    continue;
  }

  if ($status >= 400) {
    fail_proxy($status, 'upstream returned HTTP ' . $status);
  }

  echo $body;
  exit;
}
