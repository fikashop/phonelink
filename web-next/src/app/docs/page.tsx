'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';
import { apiOrigin } from '@/lib/api';
import openApiJson from '../../../public/openapi.json';
import CliReference from './CliReference';
import Changelog from './Changelog';

type Parameter = {
  name: string;
  in: 'path' | 'query' | 'header';
  required?: boolean;
  description?: string;
  schema?: { type?: string; default?: unknown; minimum?: number; maximum?: number };
};

type ApiOperation = {
  operationId: string;
  summary: string;
  description: string;
  security?: Array<Record<string, string[]>>;
  parameters?: Parameter[];
  requestBody?: any;
  responses?: Record<string, any>;
  'x-required-scopes'?: string[];
  'x-phonelink-category'?: string;
};

type OperationEntry = {
  id: string;
  method: string;
  path: string;
  pathItem: any;
  operation: ApiOperation;
};

type ApiResponseState = {
  status?: number;
  statusText?: string;
  body?: unknown;
  networkError?: string;
  at: number;
};

const spec = openApiJson as any;
const methodOrder = ['get', 'post', 'put', 'patch', 'delete'];

const operations: OperationEntry[] = Object.entries(spec.paths as Record<string, any>).flatMap(([path, pathItem]) =>
  methodOrder.flatMap((method) => {
    const operation = pathItem[method] as ApiOperation | undefined;
    return operation
      ? [{
          id: operation.operationId,
          method: method.toUpperCase(),
          path,
          pathItem,
          operation,
        }]
      : [];
  }),
);

const operationById = new Map(operations.map((entry) => [entry.id, entry]));

const navGroups: Array<{ title: string; items: Array<{ id: string; label: string; operationId?: string; kind?: string }> }> = [
  {
    title: 'Getting Started',
    items: [
      { id: 'authentication', label: 'Authentication', kind: 'authentication' },
      { id: 'getApiInfo', label: 'API and relay info', operationId: 'getApiInfo' },
    ],
  },
  {
    title: 'Devices API',
    items: [
      { id: 'listDevices', label: 'List Devices', operationId: 'listDevices' },
      { id: 'getDevice', label: 'Get a Device', operationId: 'getDevice' },
      { id: 'getCachedScreenFrame', label: 'Cached Screen Frame', operationId: 'getCachedScreenFrame' },
    ],
  },
  {
    title: 'Monitoring API',
    items: [
      { id: 'listDeviceLocations', label: 'Device Locations', operationId: 'listDeviceLocations' },
      { id: 'listDeviceCommandLogs', label: 'Command Logs', operationId: 'listDeviceCommandLogs' },
    ],
  },
  {
    title: 'Device Commands',
    items: [
      { id: 'sendDeviceCommand', label: 'Send a Command', operationId: 'sendDeviceCommand' },
      { id: 'command-catalog', label: 'All Commands', kind: 'command-catalog' },
    ],
  },
  {
    title: 'Resources',
    items: [
      { id: 'cli-reference', label: 'PhoneLink CLI', kind: 'cli-reference' },
      { id: 'code-examples', label: 'Code Examples', kind: 'code-examples' },
      { id: 'changelog', label: 'Changelog', kind: 'changelog' },
    ],
  },
];

const commandGroups = (spec['x-phonelink-command-groups'] || []) as Array<{
  name: string;
  description?: string;
  commands: Array<{
    name: string;
    summary: string;
    args: Array<{ name: string; type?: string; required?: boolean; default?: unknown; description?: string; sensitive?: boolean }>;
  }>;
}>;
const blockedCommands = new Set<string>(spec['x-phonelink-commandPolicy']?.apiKeyBlocked || []);
const allowedDpcCommands = new Set<string>(spec['x-phonelink-commandPolicy']?.dpcReadOnlyCommandsAllowed || []);
const commandAliases = (spec['x-phonelink-aliases'] || {}) as Record<string, string>;

// Neutral default for the command endpoint: key-allowed, needs no args,
// and cannot change device state. The catalog/spec carry the real examples.
const DEFAULT_COMMAND = 'ping';

function canonicalCommand(name: string): string {
  return commandAliases[name] || name;
}

function commandBodyExample(commandName: string): string {
  const command = commandGroups.flatMap((group) => group.commands).find((entry) => entry.name === commandName);
  const args: Record<string, unknown> = {};
  for (const arg of command?.args || []) {
    if (arg.default !== undefined) {
      args[arg.name] = arg.default;
    } else if (arg.required) {
      args[arg.name] = arg.type === 'boolean'
        ? false
        : arg.type === 'number' || arg.type === 'integer'
          ? 0
          : arg.type === 'object'
            ? {}
            : arg.type === 'array'
              ? []
              : `<${arg.name}>`;
    }
  }
  return JSON.stringify({ cmd: commandName, ...(Object.keys(args).length ? { args } : {}) }, null, 2);
}

function isApiKeyCommandAllowed(name: string): boolean {
  const canonical = canonicalCommand(name);
  if (blockedCommands.has(canonical)) return false;
  if (canonical.startsWith('dpc_') && !allowedDpcCommands.has(canonical)) return false;
  return true;
}

function methodClass(method: string): string {
  return `method-${method.toLowerCase()}`;
}

function resolveReference(ref: string): any {
  if (!ref.startsWith('#/')) return {};
  return ref.slice(2).split('/').reduce((value: any, part) => value?.[part], spec) || {};
}

function getParameters(entry: OperationEntry): Parameter[] {
  const inherited = (entry.pathItem.parameters || []).map((p: any) => p.$ref ? resolveReference(p.$ref) : p);
  const local = (entry.operation.parameters || []).map((p: any) => p.$ref ? resolveReference(p.$ref) : p);
  const merged = [...inherited, ...local];
  return merged.filter((p, index) => merged.findIndex((other) => other.name === p.name && other.in === p.in) === index);
}

function getJsonExample(value: any): unknown {
  if (!value) return undefined;
  if (value.example !== undefined) return value.example;
  const firstExample = Object.values(value.examples || {})[0] as any;
  if (firstExample?.value !== undefined) return firstExample.value;
  return undefined;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function phpQuote(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function upperEnv(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^a-zA-Z0-9]+/g, '_').toUpperCase();
}

function codePath(path: string, values: Record<string, string>, mode: 'curl' | 'literal'): string {
  return path.replace(/\{([^}]+)\}/g, (_match, name: string) => {
    const value = values[name]?.trim();
    if (value) return encodeURIComponent(value);
    return mode === 'curl' ? `$${upperEnv(name)}` : `{${name}}`;
  });
}

function readBodyExample(entry?: OperationEntry): string {
  if (!entry?.operation.requestBody) return '';
  const json = entry.operation.requestBody.content?.['application/json'];
  const example = getJsonExample(json) ?? json?.schema?.example ?? {};
  return JSON.stringify(example, null, 2);
}

function getRequestBodySchema(entry?: OperationEntry): any {
  const schema = entry?.operation.requestBody?.content?.['application/json']?.schema;
  if (!schema) return undefined;
  return schema.$ref ? resolveReference(schema.$ref) : schema;
}

function requestFieldDetail(schema: any): string {
  if (schema?.default !== undefined) return `default ${JSON.stringify(schema.default)}`;
  if (schema?.minimum !== undefined || schema?.maximum !== undefined) {
    return `${schema.minimum ?? '…'}–${schema.maximum ?? '…'}`;
  }
  return '';
}

function codeForRequest(
  language: string,
  entry: OperationEntry | undefined,
  pathValues: Record<string, string>,
  queryValues: Record<string, string>,
  bodyText: string,
  baseUrl: string,
): string {
  if (!entry) return 'curl -s "$BASE/api/devices" -H "Authorization: Bearer $TOKEN"';

  const hasBody = Boolean(entry.operation.requestBody);
  const hasAuth = (entry.operation.security || []).length > 0;
  const method = entry.method;
  const routePath = codePath(entry.path, pathValues, language === 'cURL' ? 'curl' : 'literal');
  const query = Object.entries(queryValues).filter(([, value]) => value.trim()).map(([name, value]) => [name, value.trim()]);
  const queryString = query.length
    ? `?${query.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&')}`
    : '';
  let parsedBody: unknown = {};
  try { parsedBody = bodyText ? JSON.parse(bodyText) : {}; } catch { parsedBody = {}; }
  const bodyJson = JSON.stringify(parsedBody, null, 2);
  const bodyCompact = JSON.stringify(parsedBody);
  const pathNames = [...new Set((routePath.match(/\{([^}]+)\}/g) || []).map((s) => s.slice(1, -1)))];

  if (language === 'cURL') {
    const lines = [`curl -s -X ${method} "$BASE${routePath}${queryString}"`];
    if (hasAuth) lines.push('-H "Authorization: Bearer $TOKEN"');
    if (hasBody) lines.push("-H 'Content-Type: application/json'", `-d ${shellQuote(bodyCompact)}`);
    return `${lines.join(' ' + String.fromCharCode(92) + '\n  ')} | jq .`;
  }

  if (language === 'JavaScript') {
    const pathLines = pathNames.map((name) =>
      `path = path.replace(${JSON.stringify(`{${name}}`)}, encodeURIComponent(${upperEnv(name)}));`,
    ).join('\n');
    const paramsLines = query.map(([key, value]) => `url.searchParams.set(${JSON.stringify(key)}, ${JSON.stringify(value)});`).join('\n');
    return `const BASE = process.env.BASE || ${JSON.stringify(baseUrl || 'https://phonelink.fikashop.app')};
const TOKEN = process.env.TOKEN || '';
${pathNames.map((name) => `const ${upperEnv(name)} = process.env.${upperEnv(name)} || '';`).join('\n')}
let path = ${JSON.stringify(routePath)};
${pathLines}
const url = new URL(path, BASE);
${paramsLines}
const response = await fetch(url, {
  method: ${JSON.stringify(method)},${hasAuth ? `
  headers: { Authorization: \`Bearer \${TOKEN}\`${hasBody ? ', "Content-Type": "application/json"' : ''} },` : hasBody ? `
  headers: { "Content-Type": "application/json" },` : ''}${hasBody ? `
  body: JSON.stringify(${bodyJson})` : ''}
});
console.log(response.status, await response.json());`;
  }

  if (language === 'Python') {
    const pathLine = pathNames.length
      ? `path = ${JSON.stringify(routePath)}.format(${pathNames.map((name) => `${name}=${upperEnv(name)}`).join(', ')})`
      : `path = ${JSON.stringify(routePath)}`;
    const paramsLine = query.length ? `params = ${JSON.stringify(Object.fromEntries(query), null, 2)}` : 'params = {}';
    return `import json
import os
import requests

BASE = os.getenv("BASE", ${JSON.stringify(baseUrl || 'https://phonelink.fikashop.app')})
TOKEN = os.getenv("TOKEN", "")
${pathNames.map((name) => `${upperEnv(name)} = os.getenv("${upperEnv(name)}", "")`).join('\n')}
${pathLine}
${paramsLine}
response = requests.request(
    ${JSON.stringify(method)},
    BASE.rstrip("/") + path,
    params=params,${hasAuth ? `
    headers={"Authorization": f"Bearer {TOKEN}"},` : ''}${hasBody ? `
    json=json.loads(${JSON.stringify(bodyText || '{}')}),` : ''}
)
print(response.status_code, response.json())`;
  }

  const phpPath = routePath.split(/(\{[^}]+\})/g).filter(Boolean).map((part) => {
    const match = part.match(/^\{([^}]+)\}$/);
    return match ? `rawurlencode($${upperEnv(match[1])})` : JSON.stringify(part);
  }).join(' . ');
  const phpQuery = query.length
    ? `[${query.map(([key, value]) => `${phpQuote(key)} => ${phpQuote(value)}`).join(', ')}]`
    : '[]';
  return `<?php
$base = getenv('BASE') ?: ${JSON.stringify(baseUrl || 'https://phonelink.fikashop.app')};
$token = getenv('TOKEN') ?: '';
${pathNames.map((name) => `$${upperEnv(name)} = getenv('${upperEnv(name)}') ?: '';`).join('\n')}
$path = ${phpPath};
$query = ${phpQuery};
$url = rtrim($base, '/') . $path . ($query ? '?' . http_build_query($query) : '');
$headers = ['Accept: application/json'${hasAuth ? `, 'Authorization: Bearer ' . $token` : ''}${hasBody ? `, 'Content-Type: application/json'` : ''}];
$ch = curl_init($url);
curl_setopt_array($ch, [
  CURLOPT_CUSTOMREQUEST => ${JSON.stringify(method)},
  CURLOPT_HTTPHEADER => $headers,
  CURLOPT_RETURNTRANSFER => true,${hasBody ? `
  CURLOPT_POSTFIELDS => ${phpQuote(bodyText || '{}')},` : ''}
]);
$body = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);
echo $status . " " . $body;`;
}

function responseSample(status: string, response: any, operationId = '', command = ''): unknown {
  const json = response?.content?.['application/json'];
  const example = getJsonExample(json);
  const displayCommand = command || DEFAULT_COMMAND;
  const canonical = canonicalCommand(displayCommand);

  // The command endpoint's errors echo the submitted command and use the
  // canonical (alias-resolved) name in messages, exactly as the relay
  // returns them. These cases are derived from the command currently in
  // the request body rather than from whichever example the spec carries.
  if (operationId === 'sendDeviceCommand') {
    if (status === '400') {
      return command
        ? { ok: false, cmd: displayCommand, error: `unknown command: ${canonical}` }
        : { error: 'cmd is required' };
    }
    if (status === '403') {
      if (!isApiKeyCommandAllowed(displayCommand)) {
        return { ok: false, cmd: displayCommand, error: `${canonical} is blocked for API keys` };
      }
      if (canonical === 'wipe_data') {
        return { ok: false, cmd: displayCommand, error: 'admin password confirmation is required for wipe_data' };
      }
      return { error: 'forbidden for this device' };
    }
    if (status === '404') return { error: 'device not found' };
    if (status === '413' && canonical === 'fs_chunk_bin') {
      return { ok: false, cmd: displayCommand, error: 'fs_chunk_bin file too large to buffer' };
    }
    if (status === '429') return { ok: false, cmd: displayCommand, error: 'too many commands for this API key, try again later' };
    if (status === '503') return { ok: false, cmd: displayCommand, error: 'device is offline' };
    if (status === '504') return { ok: false, cmd: displayCommand, error: `${canonical} timed out` };
    if (status.startsWith('5')) return { ok: false, cmd: displayCommand, error: 'internal server error' };
    if (status.startsWith('2') && example && typeof example === 'object' && !Array.isArray(example)) {
      const specExample = example as Record<string, unknown>;
      // Only reuse the spec's success payload when it was written for this
      // command; otherwise show the envelope with an empty data object.
      if (typeof specExample.cmd === 'string' && canonicalCommand(specExample.cmd) === canonical) {
        return { ...specExample, cmd: displayCommand };
      }
      return { ok: true, cmd: displayCommand, data: {} };
    }
  }

  if (example !== undefined) return example;
  if (status === '401') return { error: 'authentication required' };
  if (status === '403') return { error: 'forbidden' };
  if (status === '404') return { error: 'not found' };
  if (status === '400') return { error: 'invalid request' };
  if (status === '409') return { error: 'conflict' };
  if (status === '413') return { error: 'payload too large' };
  if (status.startsWith('5')) return { error: 'internal server error' };
  return undefined;
}

function JsonBlock({ value, compact = false }: { value: unknown; compact?: boolean }) {
  return <pre className={`docs-json${compact ? ' compact' : ''}`}><code>{JSON.stringify(value, null, 2)}</code></pre>;
}

const CODE_LANGUAGES = ['cURL', 'JavaScript', 'Python', 'PHP'];

function LanguageSelector({
  value,
  onChange,
  variant,
}: {
  value: string;
  onChange: (language: string) => void;
  variant: 'dark' | 'light';
}) {
  const activeIndex = Math.max(0, CODE_LANGUAGES.indexOf(value));
  return (
    <div
      className={`language-slider language-slider--${variant}`}
      role="tablist"
      aria-label="Code language"
      style={{ '--lang-index': activeIndex } as React.CSSProperties}
    >
      <span className="language-slider__thumb" aria-hidden="true" />
      {CODE_LANGUAGES.map((lang) => (
        <button
          type="button"
          key={lang}
          role="tab"
          aria-selected={value === lang}
          className={value === lang ? 'active' : ''}
          onClick={() => onChange(lang)}
        >
          {lang}
        </button>
      ))}
    </div>
  );
}

export default function DocsPage() {
  const [selectedId, setSelectedId] = useState('sendDeviceCommand');
  const [selectedCommand, setSelectedCommand] = useState(DEFAULT_COMMAND);
  const [endpointSearch, setEndpointSearch] = useState('');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [pathValues, setPathValues] = useState<Record<string, string>>({});
  const [queryValues, setQueryValues] = useState<Record<string, string>>({});
  const [requestBody, setRequestBody] = useState(readBodyExample(operationById.get('sendDeviceCommand')));
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [language, setLanguage] = useState('cURL');
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [response, setResponse] = useState<ApiResponseState | null>(null);
  const [busy, setBusy] = useState(false);
  const [mobilePanel, setMobilePanel] = useState<'request' | 'response'>('request');
  const [tryMode, setTryMode] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const endpointSearchRef = useRef<HTMLInputElement>(null);
  const requestPanelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setBaseUrl(apiOrigin());
    const params = new URLSearchParams(window.location.search);
    const operation = params.get('operation');
    const item = params.get('item');
    if (item === 'cli' || item === 'cli-reference') {
      setSelectedId('cli-reference');
      return;
    }
    if (item === 'changelog') {
      setSelectedId('changelog');
      return;
    }
    if (item === 'code-examples') {
      setSelectedId('code-examples');
      return;
    }
    if (operation && operationById.has(operation)) {
      setSelectedId(operation);
      setRequestBody(readBodyExample(operationById.get(operation)));
    }
  }, []);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editing = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      if (event.key === '/' && !editing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        endpointSearchRef.current?.focus();
      }
      if (event.key === 'Escape' && navOpen) setNavOpen(false);
    };
    document.addEventListener('keydown', handleShortcut);
    return () => document.removeEventListener('keydown', handleShortcut);
  }, [navOpen]);

  const selectedEntry = operationById.get(selectedId);
  const isCommandCatalog = selectedId === 'command-catalog';
  const isAuthenticationPage = selectedId === 'authentication';
  const isCodeExamplesPage = selectedId === 'code-examples';
  const isChangelogPage = selectedId === 'changelog';
  const isCliPage = selectedId === 'cli-reference';
  const pathParameters = selectedEntry ? getParameters(selectedEntry).filter((p) => p.in === 'path') : [];
  const queryParameters = selectedEntry ? getParameters(selectedEntry).filter((p) => p.in === 'query') : [];
  const requiresKey = Boolean(selectedEntry && (selectedEntry.operation.security || []).length > 0);
  const requiredScopes = selectedEntry?.operation['x-required-scopes'] || [];
  const isBodyEditable = Boolean(selectedEntry?.operation.requestBody);
  const parsedBodyCommand = (() => {
    if (selectedEntry?.id !== 'sendDeviceCommand') return '';
    try { return String(JSON.parse(requestBody || '{}').cmd || ''); } catch { return ''; }
  })();
  const currentCommand = parsedBodyCommand || selectedCommand;
  const currentCommandAllowed = isApiKeyCommandAllowed(currentCommand);
  const requestBodySchema = selectedEntry ? getRequestBodySchema(selectedEntry) : undefined;
  const requestBodyFields = requestBodySchema?.properties
    ? Object.entries(requestBodySchema.properties).map(([name, rawSchema]: [string, any]) => ({
        name,
        schema: rawSchema?.$ref ? resolveReference(rawSchema.$ref) : rawSchema,
        required: (requestBodySchema.required || []).includes(name),
      }))
    : [];
  const requestBodyError = (() => {
    if (!isBodyEditable) return null;
    if (!requestBody.trim()) return 'Request body is empty.';
    try { JSON.parse(requestBody); return null; } catch (e) { return e instanceof Error ? e.message : 'Invalid JSON'; }
  })();

  const flatCommands = useMemo(
    () => commandGroups.flatMap((group) => group.commands.map((command) => ({ ...command, group: group.name }))),
    [],
  );

  const filteredGroups = useMemo(() => navGroups.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      const operation = item.operationId ? operationById.get(item.operationId) : undefined;
      const query = endpointSearch.trim().toLowerCase();
      if (!query) return true;
      const base = `${item.label} ${item.id} ${operation?.path || ''} ${operation?.method || ''}`.toLowerCase();
      const commandsMatch = item.kind === 'command-catalog'
        && flatCommands.some((cmd) => `${cmd.name} ${cmd.summary} ${cmd.group}`.toLowerCase().includes(query));
      return base.includes(query) || commandsMatch;
    }),
  })).filter((group) => group.items.length > 0), [endpointSearch, flatCommands]);

  const selectedNavItem = navGroups.flatMap((g) => g.items).find((item) => item.id === selectedId);
  const currentCode = codeForRequest(language, selectedEntry, pathValues, queryValues, requestBody, baseUrl);

  const selectItem = (id: string, operationId?: string) => {
    const nextId = operationId || id;
    setSelectedId(nextId);
    // Only the command endpoint has a command to reset; leave the last
    // choice untouched when navigating anywhere else.
    if (nextId === 'sendDeviceCommand') setSelectedCommand(DEFAULT_COMMAND);
    setPathValues({});
    setQueryValues({});
    setResponse(null);
    const entry = operationById.get(nextId);
    setRequestBody(readBodyExample(entry));
    setNavOpen(false);
    setTryMode(false);
  };

  const selectCommand = (commandName: string) => {
    setSelectedId('sendDeviceCommand');
    setSelectedCommand(commandName);
    setPathValues({});
    setQueryValues({});
    setRequestBody(commandBodyExample(commandName));
    setResponse(null);
    setNavOpen(false);
    setTryMode(false);
  };

  const formatRequestBody = () => {
    if (requestBodyError) return;
    try { setRequestBody(JSON.stringify(JSON.parse(requestBody), null, 2)); } catch { /* validated above */ }
  };

  const tryIt = () => {
    setTryMode(true);
    setMobilePanel('request');
    requestPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const firstPathName = pathParameters[0]?.name;
    const focusTarget = firstPathName
      ? `docs-path-${firstPathName}`
      : requiresKey
        ? 'docs-api-key'
        : isBodyEditable
          ? 'docs-body-editor'
          : 'docs-base-url';
    window.requestAnimationFrame(() => document.getElementById(focusTarget)?.focus());
  };

  const runRequest = async () => {
    if (!selectedEntry) {
      setResponse({ networkError: 'Select an implemented endpoint before running a request.', at: Date.now() });
      setMobilePanel('response');
      return;
    }
    if (requiresKey && !apiKey.trim()) {
      setResponse({ networkError: 'Paste a developer API key above. It stays in this page only and is not saved.', at: Date.now() });
      setMobilePanel('response');
      return;
    }
    if (selectedEntry.id === 'sendDeviceCommand' && !currentCommandAllowed) {
      setResponse({ status: 403, statusText: 'Command blocked for API keys', body: { ok: false, cmd: currentCommand, error: `${currentCommand} is blocked for API keys` }, at: Date.now() });
      setMobilePanel('response');
      return;
    }

    let bodyValue: unknown;
    if (isBodyEditable) {
      try {
        bodyValue = JSON.parse(requestBody);
      } catch {
        setResponse({ networkError: 'Request body is not valid JSON. Correct it before sending.', at: Date.now() });
        setMobilePanel('response');
        return;
      }
    }

    let parsedBase: URL;
    try {
      parsedBase = new URL(baseUrl);
    } catch {
      setResponse({ networkError: 'Enter a valid API base URL before sending the request.', at: Date.now() });
      setMobilePanel('response');
      return;
    }
    if (parsedBase.username || parsedBase.password) {
      setResponse({ networkError: 'Do not put credentials in the base URL. Use the Bearer key field instead.', at: Date.now() });
      setMobilePanel('response');
      return;
    }
    const loopbackHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
    if (requiresKey && parsedBase.protocol !== 'https:' && !loopbackHosts.has(parsedBase.hostname)) {
      setResponse({ networkError: 'API keys are sent only over HTTPS. HTTP is allowed here only for localhost development.', at: Date.now() });
      setMobilePanel('response');
      return;
    }

    let relativePath = selectedEntry.path;
    for (const parameter of pathParameters) {
      const value = String(pathValues[parameter.name] || '').trim();
      if (parameter.required && !value) {
        setResponse({ networkError: `Enter the required path parameter “${parameter.name}”.`, at: Date.now() });
        setMobilePanel('response');
        return;
      }
      relativePath = relativePath.replace(`{${parameter.name}}`, encodeURIComponent(value));
    }
    const url = new URL(relativePath, `${baseUrl.replace(/\/+$/, '')}/`);
    for (const parameter of queryParameters) {
      const value = String(queryValues[parameter.name] || '').trim();
      if (value) url.searchParams.set(parameter.name, value);
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (requiresKey) headers.Authorization = `Bearer ${apiKey}`;
    if (isBodyEditable) headers['Content-Type'] = 'application/json';
    setBusy(true);
    setResponse(null);
    setMobilePanel('response');
    try {
      const res = await fetch(url.toString(), {
        method: selectedEntry.method,
        headers,
        ...(isBodyEditable ? { body: JSON.stringify(bodyValue) } : {}),
        credentials: 'omit',
        redirect: 'error',
      });
      const text = await res.text();
      let parsed: unknown = text;
      try { parsed = text ? JSON.parse(text) : null; } catch { /* non-JSON response */ }
      setResponse({ status: res.status, statusText: res.statusText, body: parsed, at: Date.now() });
    } catch (error: any) {
      setResponse({ networkError: error?.message || 'Request failed. Check the API base URL and network connection.', at: Date.now() });
    } finally {
      setBusy(false);
    }
  };

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(currentCode);
      setCopyState('copied');
      window.setTimeout(() => setCopyState('idle'), 1600);
    } catch {
      setCopyState('failed');
      window.setTimeout(() => setCopyState('idle'), 2600);
    }
  };

  return (
    <div className={`docs-app${isCliPage || isChangelogPage ? ' docs-app--wide' : ''}`}>
      {navOpen ? <button className="docs-nav-backdrop" aria-label="Close endpoint navigation" onClick={() => setNavOpen(false)} /> : null}
      <aside className={`docs-sidebar${navOpen ? ' is-open' : ''}`} aria-label="API endpoint navigation">
        <div className="docs-brand-row">
          <Link href="/" className="docs-brand">
            <span>Phone<span className="docs-brand-accent">Link</span></span>
          </Link>
          <Link href="/" className="docs-brand-sub">Developer API</Link>
        </div>
        <label className="docs-search">
          <PortalIcon name="search" className="docs-search-icon" />
          <input
            ref={endpointSearchRef}
            type="search"
            value={endpointSearch}
            onChange={(event) => setEndpointSearch(event.target.value)}
            placeholder="Search endpoints"
            aria-label="Search API endpoints"
          />
          <kbd>/</kbd>
        </label>
        <div className="docs-sidebar-scroll">
          {filteredGroups.length ? filteredGroups.map((group) => (
            <section className="docs-nav-group" key={group.title}>
              <h2>{group.title}</h2>
              {group.items.map((item) => {
                const operation = item.operationId ? operationById.get(item.operationId) : undefined;
                return (
                  <button
                    type="button"
                    key={item.id}
                    className={`docs-nav-item${selectedId === (item.operationId || item.id) ? ' active' : ''}`}
                    onClick={() => selectItem(item.id, item.operationId)}
                  >
                    {operation ? <span className={`docs-nav-method ${methodClass(operation.method)}`}>{operation.method}</span> : <span className="docs-nav-kind">{item.kind === 'command-catalog' ? 'CMD' : item.kind === 'authentication' ? 'KEY' : 'DOC'}</span>}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </section>
          )) : (
            <div className="docs-empty-search">
              <strong>No matching docs</strong>
              <span>Try a route, method, or command name.</span>
            </div>
          )}
        </div>
        <div className="docs-sidebar-footer">
          <PortalIcon name="external" className="docs-footer-mark" />
          <span>OpenAPI 3.1</span>
          <a href="/openapi.json" target="_blank" rel="noreferrer">JSON spec</a>
        </div>
        <div className="docs-sidebar-footer-links">
          <Link href="/console/dashboard">Console</Link>
        </div>
      </aside>

      <main className="docs-main">
        <div className="docs-mobile-toolbar">
          <button type="button" className="docs-mobile-menu" onClick={() => setNavOpen(true)} aria-label="Open endpoint navigation" aria-expanded={navOpen}><PortalIcon name="menu" /></button>
          <Link href="/" className="docs-mobile-brand">Phone<span>Link</span> API</Link>
          <Link href="/console/dashboard" className="docs-mobile-console">Console <PortalIcon name="external" /></Link>
        </div>
        <div className="docs-reading-scroll">
          <div className="docs-breadcrumb">
            <Link href="/">PhoneLink API</Link><span>/</span>
            <span>{selectedEntry?.operation['x-phonelink-category'] || selectedNavItem?.label || 'Reference'}</span>
          </div>

          {selectedEntry ? (
            <>
              <div className="docs-endpoint-title-row">
                <div>
                  <h1>{selectedEntry.operation.summary}</h1>
                  <div className="docs-endpoint-path">
                    <span className={`docs-method ${methodClass(selectedEntry.method)}`}>{selectedEntry.method}</span>
                    <code>{selectedEntry.path}</code>
                  </div>
                </div>
                <button type="button" className={`docs-try-button${tryMode ? ' active' : ''}`} onClick={tryIt} aria-pressed={tryMode}>
                  <PortalIcon name={tryMode ? 'check' : 'play'} /> {tryMode ? 'Request ready' : 'Try it out'}
                </button>
              </div>
              <p className="docs-description">{selectedEntry.operation.description}</p>

              <section className="docs-reference-section">
                <div className="docs-section-title-row">
                  <h2>Authentication</h2>
                  <span className={`docs-auth-pill${requiresKey ? '' : ' public'}`}>{requiresKey ? 'Bearer key' : 'Public'}</span>
                </div>
                <p>
                  {requiresKey
                    ? <>Send <code>Authorization: Bearer &lt;API_KEY&gt;</code>.{requiredScopes.length ? <> Required scope: {requiredScopes.map((scope) => <code className="docs-inline-scope" key={scope}>{scope}</code>)}.</> : null}</>
                    : 'No API key is required for this endpoint.'}
                </p>
                {requiresKey ? (
                  <p className="docs-helper-text">Keys are tenant-scoped. Command keys can only run commands allowed by the PhoneLink API key policy.</p>
                ) : null}
              </section>

              {pathParameters.length ? (
                <section className="docs-reference-section">
                  <h2>Path parameters</h2>
                  <div className="docs-parameter-list">
                    {pathParameters.map((parameter) => (
                      <div className="docs-parameter-row" key={`path-${parameter.name}`}>
                        <div className="docs-parameter-description">
                          <div><code className="param-name">{parameter.name}</code><span className="param-type">{parameter.schema?.type || 'string'}</span>{parameter.required ? <span className="param-required">required</span> : <span className="param-optional">optional</span>}</div>
                          <p>{parameter.description || 'Path value for this request.'}</p>
                        </div>
                        <input
                          className="docs-param-input"
                          id={`docs-path-${parameter.name}`}
                          aria-label={`Path parameter ${parameter.name}`}
                          placeholder={parameter.required ? `Enter ${parameter.name}` : 'Optional'}
                          value={pathValues[parameter.name] || ''}
                          onChange={(event) => setPathValues((prev) => ({ ...prev, [parameter.name]: event.target.value }))}
                        />
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {queryParameters.length ? (
                <section className="docs-reference-section">
                  <h2>Query parameters</h2>
                  <div className="docs-parameter-list">
                    {queryParameters.map((parameter) => (
                      <div className="docs-parameter-row" key={`query-${parameter.name}`}>
                        <div className="docs-parameter-description">
                          <div><code className="param-name">{parameter.name}</code><span className="param-type">{parameter.schema?.type || 'string'}</span>{parameter.required ? <span className="param-required">required</span> : <span className="param-optional">optional</span>}</div>
                          <p>{parameter.description || 'Query value for this request.'}</p>
                        </div>
                        <input
                          className="docs-param-input"
                          aria-label={`Query parameter ${parameter.name}`}
                          type={parameter.schema?.type === 'integer' ? 'number' : 'text'}
                          placeholder={parameter.schema?.default !== undefined ? `Default ${parameter.schema.default}` : parameter.required ? `Enter ${parameter.name}` : 'Optional'}
                          value={queryValues[parameter.name] || ''}
                          onChange={(event) => setQueryValues((prev) => ({ ...prev, [parameter.name]: event.target.value }))}
                        />
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {isBodyEditable ? (
                <section className="docs-reference-section">
                  <div className="docs-section-title-row">
                    <h2>Request body</h2>
                    <span className="docs-content-type">application/json</span>
                  </div>
                  <p>{selectedEntry.operation.requestBody.description || 'JSON request body.'}</p>
                  {requestBodyFields.length ? (
                    <div className="docs-parameter-list docs-body-field-list">
                      {requestBodyFields.map((field) => (
                        <div className="docs-parameter-row" key={`body-${field.name}`}>
                          <div className="docs-parameter-description">
                            <div>
                              <code className="param-name">{field.name}</code>
                              <span className="param-type">{field.schema?.type || 'value'}</span>
                              {field.required ? <span className="param-required">required</span> : <span className="param-optional">optional</span>}
                              {field.schema?.writeOnly ? <span className="param-optional">write-only</span> : null}
                            </div>
                            <p>{field.schema?.description || 'JSON request body field.'}</p>
                          </div>
                          <span className="docs-body-field-detail">{requestFieldDetail(field.schema)}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <textarea
                    className="docs-body-editor"
                    id="docs-body-editor"
                    aria-label="Edit request body JSON"
                    spellCheck={false}
                    value={requestBody}
                    onChange={(event) => setRequestBody(event.target.value)}
                  />
                  <div className="docs-body-tools">
                    {requestBodyError
                      ? <p className="docs-body-error" role="alert">Invalid JSON: {requestBodyError}</p>
                      : <p className="docs-helper-text">Valid JSON. Edit before using Try It.</p>}
                    <button type="button" className="docs-body-format-button" onClick={formatRequestBody} disabled={Boolean(requestBodyError)}>Format JSON</button>
                  </div>
                  <p className="docs-helper-text">For device commands, <code>cmd</code> names a supported Android command and <code>args</code> holds its command-specific fields.</p>
                </section>
              ) : null}

              {selectedEntry.id === 'sendDeviceCommand' ? (
                <section className="docs-reference-section docs-command-spotlight">
                  <div className="docs-section-title-row">
                  <h2>Command access</h2>
                  <span className={`command-availability ${currentCommandAllowed ? 'available' : 'restricted'}`}>
                      {currentCommandAllowed ? 'Command scope allowed' : 'Blocked for API keys'}
                    </span>
                  </div>
                  <p>
                    {commandAliases[currentCommand]
                      ? <><code>{currentCommand}</code> is a server alias for <code>{canonicalCommand(currentCommand)}</code>. </>
                      : null}
                    This request returns the command result in <code>data</code>.
                    API keys require <code>devices:command</code>; the default command limit is 120 requests per minute per key.
                  </p>
                  {!currentCommandAllowed ? <p className="docs-policy-warning">This command is blocked for API keys. The relay enforces this policy even if a request is edited manually.</p> : null}
                  {currentCommand === 'dpc_status' ? <p className="docs-policy-warning">The on-device DPC status response can contain a recovery token; handle this response as sensitive.</p> : null}
                </section>
              ) : null}

              <section className="docs-reference-section docs-responses">
                <h2>Responses</h2>
                <div className="docs-response-list">
                  {Object.entries(selectedEntry.operation.responses || {}).map(([status, value]: [string, any]) => {
                    const sample = responseSample(status, value, selectedEntry.id, parsedBodyCommand);
                    return (
                      <details className="docs-response-detail" key={status}>
                        <summary>
                          <span className={`response-status-dot status-${status[0]}`} />
                          <strong>{status}</strong>
                          <span>{value.description}</span>
                          <PortalIcon name="chevron" className="response-expand" />
                        </summary>
                        {sample !== undefined ? (
                          <>
                            <span className="docs-example-label">Example response</span>
                            <JsonBlock value={sample} compact />
                          </>
                        ) : null}
                      </details>
                    );
                  })}
                </div>
              </section>

              <div className="docs-reading-footer">
                <span>Request details are taken from the PhoneLink OpenAPI specification.</span>
                  <a href="/openapi.json" target="_blank" rel="noreferrer">View spec <PortalIcon name="external" /></a>
              </div>
            </>
          ) : isAuthenticationPage ? (
            <section className="docs-static-page">
              <h1>Authentication</h1>
              <p className="docs-description">Use a developer API key as a Bearer credential from your server or integration.</p>
              <div className="docs-callout">
                <strong>Create a key in PhoneLink Settings.</strong>
                <p>Sign in to the administration console, open Settings, then Developer API Keys. Choose a scope and expiry, then copy the key once.</p>
                <Link href="/console/settings">Manage API keys in Settings <PortalIcon name="external" /></Link>
              </div>
              <section className="docs-reference-section">
                <h2>Send the key in the Authorization header</h2>
                <pre className="docs-light-code"><code>{'Authorization: Bearer $TOKEN'}</code></pre>
                <p>Do not put a key in a URL, query string, client-side application, or committed source file. Store it in your server’s secret manager or environment.</p>
              </section>
              <section className="docs-reference-section">
                <h2>Scopes</h2>
                <div className="docs-scope-row"><code>devices:read</code><span>List and inspect devices, locations, logs, and the cached legacy frame route.</span></div>
                <div className="docs-scope-row"><code>devices:command</code><span>Also grants read access and permits only commands allowed for API keys.</span></div>
                <p className="docs-helper-text">A Top Admin key can access the server fleet. Other keys see only devices belonging to their administrator account.</p>
              </section>
              <section className="docs-reference-section">
                <h2>Credential lifecycle</h2>
                <ul className="docs-bullet-list">
                  <li>The secret is displayed only when the key is created; only its hash is stored by PhoneLink.</li>
                  <li>Keys may expire and can be revoked in Settings. Suspended accounts cannot use their keys.</li>
                  <li>API keys cannot manage other API keys, change account credentials, pair devices, or use Top Admin routes.</li>
                  <li>Use HTTPS. The default command rate limit is 120 requests per minute per API key.</li>
                </ul>
              </section>
            </section>
          ) : isCommandCatalog ? (
            <section className="docs-static-page docs-catalog-page">
              <h1>Command catalog</h1>
              <p className="docs-description">Commands supported by the current Android command handler. Availability can also depend on device permissions, Android version, and whether the device is online.</p>
              <label className="docs-catalog-search">
                <PortalIcon name="search" />
                <input type="search" value={catalogSearch} onChange={(event) => setCatalogSearch(event.target.value)} placeholder="Filter commands" aria-label="Filter device commands" />
              </label>
              {commandGroups.map((group) => {
                const entries = group.commands.filter((cmd) => `${cmd.name} ${cmd.summary} ${group.name}`.toLowerCase().includes(catalogSearch.trim().toLowerCase()));
                if (!entries.length) return null;
                return (
                  <section className="docs-command-group" key={group.name}>
                    <div className="docs-command-group-heading"><h2>{group.name}</h2>{group.description ? <p>{group.description}</p> : null}</div>
                    <div className="docs-command-table-wrap">
                      <table className="docs-command-table">
                      <thead><tr><th>Command</th><th>Command key</th><th>Description and arguments</th><th /></tr></thead>
                        <tbody>
                          {entries.map((command) => {
                            const keyAllowed = isApiKeyCommandAllowed(command.name);
                            return (
                              <tr key={command.name}>
                                <td><code>{command.name}</code>{commandAliases[command.name] ? <span className="command-alias">alias</span> : null}</td>
                                <td><span className={`command-availability ${keyAllowed ? 'available' : 'restricted'}`}>{keyAllowed ? 'Allowed' : 'Blocked'}</span></td>
                                <td>
                                  <span>{command.summary}</span>
                                  {command.args?.length ? <div className="command-arg-list">{command.args.map((arg) => <code key={arg.name}>{arg.name}{arg.required ? '*' : ''}: {arg.type || 'string'}{arg.sensitive ? ' · sensitive' : ''}</code>)}</div> : <div className="command-arg-list"><code>args: {'{}'}</code></div>}
                                </td>
                                <td><button type="button" className="command-try-link" onClick={() => selectCommand(command.name)}>Try <PortalIcon name="arrow-right" /></button></td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>
                );
              })}
              <p className="docs-helper-text">An alias shown here is resolved by the relay. The success response’s <code>cmd</code> uses the submitted name; audit logs record the resolved command.</p>
            </section>
          ) : isCodeExamplesPage ? (
            <section className="docs-static-page">
              <h1>Code examples</h1>
              <p className="docs-description">Examples use environment variables and the implemented command route. They never include a real API key.</p>
              <LanguageSelector value={language} onChange={setLanguage} variant="light" />
              <pre className="docs-light-code"><code>{codeForRequest(language, operationById.get('sendDeviceCommand'), {}, {}, readBodyExample(operationById.get('sendDeviceCommand')), 'https://phonelink.fikashop.app')}</code></pre>
              <p>Set <code>BASE</code>, <code>DEVICE_ID</code>, and <code>TOKEN</code> in your environment. Use a command-scoped key for the <code>ping</code> example.</p>
              <Link href="/docs?operation=sendDeviceCommand" className="docs-text-link">Open the command endpoint <PortalIcon name="arrow-right" /></Link>
            </section>
          ) : isCliPage ? (
            <CliReference />
          ) : isChangelogPage ? (
            <Changelog />
          ) : null}
        </div>
      </main>

      {!isCliPage && !isChangelogPage ? (
      <aside className="docs-right-rail" aria-label="Request and response panels">
        <div className="docs-mobile-panel-tabs">
          <button type="button" className={mobilePanel === 'request' ? 'active' : ''} onClick={() => setMobilePanel('request')}>Request</button>
          <button type="button" className={mobilePanel === 'response' ? 'active' : ''} onClick={() => setMobilePanel('response')}>Response</button>
        </div>
        <section className={`docs-code-panel docs-request-panel${tryMode ? ' is-try-active' : ''}${mobilePanel === 'response' ? ' mobile-hidden' : ''}`} ref={requestPanelRef}>
          <div className="docs-code-panel-header">
            <div className="docs-code-heading">
              <h2>Request</h2><span className="docs-live-dot" />{selectedEntry ? selectedEntry.method : 'Reference'}
              <button type="button" className="docs-inline-copy" onClick={() => void copyCode()} aria-label="Copy generated request code">
                {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Select code' : 'Copy'}
              </button>
            </div>
            <LanguageSelector value={language} onChange={setLanguage} variant="dark" />
          </div>
          {tryMode ? (
            <div className="docs-base-field">
              <label htmlFor="docs-base-url">Base URL</label>
              <input id="docs-base-url" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} spellCheck={false} aria-label="API base URL" />
            </div>
          ) : null}
          <div className="docs-code-scroll">
            <pre className="docs-code-sample"><code>{currentCode}</code></pre>
          </div>
          {tryMode && selectedEntry && requiresKey ? (
            <div className="docs-credential-field">
              <label htmlFor="docs-api-key"><span>Bearer credential</span><span className="docs-memory-note">page memory only</span></label>
              <div className="docs-credential-row">
                <input
                  id="docs-api-key"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder="Paste API key"
                  aria-label="Paste PhoneLink API key"
                />
                {apiKey ? <button type="button" className="docs-clear-key" onClick={() => setApiKey('')} aria-label="Clear API key">Clear</button> : null}
              </div>
              <p>Sent only in the Authorization header. Not added to code, URLs, local storage, or session storage.</p>
            </div>
          ) : tryMode && selectedEntry ? (
            <div className="docs-public-note"><span className="public-lock" aria-hidden="true" /> This endpoint does not require a key.</div>
          ) : tryMode ? (
            <div className="docs-public-note">Choose an implemented endpoint to prepare a request.</div>
          ) : null}
          {tryMode && selectedEntry?.id === 'sendDeviceCommand' && !currentCommandAllowed ? (
            <div className="docs-blocked-note">This command is blocked for API keys. The relay enforces this server-side.</div>
          ) : null}
          {tryMode ? <div className="docs-request-actions">
            <button type="button" className="docs-run-button" onClick={() => tryMode ? void runRequest() : tryIt()} disabled={busy || (tryMode && selectedEntry?.id === 'sendDeviceCommand' && !currentCommandAllowed)}>
              {busy ? <><span className="docs-spinner" />Sending…</> : <><PortalIcon name={tryMode ? 'play' : 'play'} /> {tryMode ? 'Send request' : 'Try it out'}</>}
            </button>
          </div> : null}
          {tryMode ? <div className="docs-request-footnote">
            <span>HTTPS recommended</span>
            <span>{selectedEntry ? `${requiredScopes[0] || 'public'}` : 'Reference content'}</span>
          </div> : null}
        </section>

        <section className={`docs-code-panel docs-response-panel${mobilePanel === 'request' ? ' mobile-hidden' : ''}`} aria-live="polite">
          <div className="docs-response-header">
            <div className="docs-code-heading"><h2>Response</h2>{response ? <time>{new Date(response.at).toLocaleTimeString()}</time> : null}</div>
            {response?.status ? (
              <span className={`docs-response-status ${response.status < 300 ? 'success' : 'error'}`}>
                <span className="response-status-dot" />{response.status} {response.statusText || ''}
              </span>
            ) : response?.networkError ? <span className="docs-response-status error">Request not sent</span> : <span className="docs-response-status idle">No response yet</span>}
          </div>
          <div className="docs-response-content">
            {response?.networkError ? (
              <div className="docs-response-error" role="alert">
                <strong>{response.status ? `HTTP ${response.status}` : 'Could not complete the request'}</strong>
                <p>{response.networkError}</p>
                {response.status && response.body ? <JsonBlock value={response.body} /> : null}
              </div>
            ) : response ? (
              <JsonBlock value={response.body} />
            ) : selectedEntry ? (
              <div className="docs-response-empty">
                <span className="response-empty-brace" aria-hidden="true">{'{ }'}</span>
                <strong>Response will appear here</strong>
                <span>Enter the required fields, paste a key when needed, then send the request.</span>
              </div>
            ) : (
              <div className="docs-response-empty">
                <span className="response-empty-brace" aria-hidden="true">{'{ }'}</span>
                <strong>Interactive response panel</strong>
                <span>Choose an implemented endpoint from the navigation.</span>
              </div>
            )}
          </div>
          <div className="docs-response-footer">
            <span>{response?.status ? 'HTTP response' : 'Responses are sent directly to your configured relay.'}</span>
            {response ? <button type="button" onClick={() => setResponse(null)}>Clear</button> : null}
          </div>
        </section>
      </aside>
      ) : null}
    </div>
  );
}
