const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

const hasScopes = scopes => Array.isArray(scopes) && scopes.length > 0;

// Fastify 路由模板是 :id，swagger 可能写成 {id}；比对前统一成 :id
const normalizePath = path => String(path || '').replace(/\{([^}]+)\}/g, ':$1');

const scopeKey = (method, path) =>
  `${String(method || '')
    .trim()
    .toUpperCase()} ${normalizePath(path)}`;

const emptyDocument = spec => ({
  openapi: spec?.openapi || '3.0.3',
  info: spec?.info || {},
  paths: {}
});

/**
 * 文档输出唯一规则：scopes 为空返回空文档；有 scopes 只保留命中的 method + path。
 * 与签名插件「空 scopes 不限制调用」不同，文档接口不把空范围当成整站文档。
 */
const filterOpenApiByScopes = (spec, scopes) => {
  const source = spec && typeof spec === 'object' ? spec : {};
  const filtered = emptyDocument(source);
  if (!hasScopes(scopes)) {
    return filtered;
  }

  const allowed = new Set(scopes.map(item => scopeKey(item?.method, item?.path)));
  Object.entries(source.paths || {}).forEach(([path, item]) => {
    if (!item || typeof item !== 'object') {
      return;
    }
    const next = {};
    HTTP_METHODS.forEach(method => {
      if (item[method] && allowed.has(scopeKey(method, path))) {
        next[method] = item[method];
      }
    });
    if (!Object.keys(next).length) {
      return;
    }
    if (item.parameters) {
      next.parameters = item.parameters;
    }
    if (item.summary) {
      next.summary = item.summary;
    }
    if (item.description) {
      next.description = item.description;
    }
    if (item.servers) {
      next.servers = item.servers;
    }
    filtered.paths[path] = next;
  });

  if (source.servers) {
    filtered.servers = source.servers;
  }
  if (source.components) {
    filtered.components = source.components;
  }
  return filtered;
};

const readOpenApiParams = request => {
  const { ['x-openapi-appid']: appId, ['x-openapi-timestamp']: timestamp, ['x-openapi-expire']: expire, ['x-openapi-signature']: signature } = request.headers;
  return Object.assign({}, { appId, timestamp, expire, signature }, request.body?.openApiParams);
};

const unauthorized = message => {
  const err = new Error(message || 'Invalid signature');
  err.statusCode = 401;
  return err;
};

/**
 * 校验 Open API 签名并挂上 scopes。文档路由自身不走 assertRequestInScope，
 * 受限密钥仍可读取自己范围内的文档。
 */
const authenticateScopedDocs = async (fastify, request) => {
  const signature = fastify.signature;
  const verify = signature?.services?.verify;
  if (typeof verify !== 'function') {
    throw unauthorized('Signature verification unavailable');
  }
  const readParams = typeof signature.options?.getOpenApiParams === 'function' ? signature.options.getOpenApiParams : readOpenApiParams;
  let verified;
  try {
    verified = await verify(readParams(request));
  } catch (e) {
    throw unauthorized(e.message || 'Invalid signature');
  }
  if (verified?.result !== true) {
    throw unauthorized(verified?.message || 'Invalid signature');
  }
  request.openApiScopes = verified.scopes;
};

module.exports = {
  hasScopes,
  normalizePath,
  filterOpenApiByScopes,
  readOpenApiParams,
  authenticateScopedDocs
};
