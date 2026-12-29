const { expect } = require('chai');
const Fastify = require('fastify');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const appRuntime = require('..');
const { getRemoteModuleConfigFile, resolveConfigUrl } = require('../libs/utils');

const createBuildDir = files => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-runtime-build-'));
  Object.keys(files).forEach(name => {
    const filePath = path.join(dir, name);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, typeof files[name] === 'string' ? files[name] : JSON.stringify(files[name]));
  });
  return dir;
};

const createApp = async ({ options = {}, config, beforeRegister } = {}) => {
  const fastify = Fastify({ logger: false });
  if (config) {
    fastify.decorate('config', config);
  }
  await fastify.register(require('@kne/fastify-sequelize'), {
    db: { dialect: 'sqlite', storage: ':memory:', logging: false }
  });
  if (beforeRegister) {
    beforeRegister(fastify);
  }
  await fastify.register(appRuntime, Object.assign({ packageJson: { name: '@kne/demo-app', version: '1.2.3' } }, options));
  await fastify.ready();
  await fastify.sequelize.sync();
  return fastify;
};

describe('@kne/fastify-app-runtime', function () {
  this.timeout(10000);
  let fastify;

  afterEach(async () => {
    if (fastify) {
      await fastify.close();
      fastify = null;
    }
  });

  describe('插件注册测试', () => {
    it('should decorate namespace and register fastify-setting with default options', async () => {
      fastify = await createApp({ options: { root: createBuildDir({}) } });
      expect(fastify.appRuntime.services.getRemoteModuleConfig).to.be.a('function');
      expect(fastify.setting.services.detail).to.be.a('function');
    });

    it('should fail to register when fastify-sequelize is not registered', async () => {
      const app = Fastify({ logger: false });
      app.register(appRuntime, { root: createBuildDir({}) });
      let error;
      try {
        await app.ready();
      } catch (e) {
        error = e;
      }
      expect(error).to.exist;
      expect(error.message).to.contain('fastify-sequelize');
      await app.close().catch(() => {});
    });

    it('should start when build directory does not exist', async () => {
      fastify = await createApp({ options: { root: path.join(os.tmpdir(), 'app-runtime-not-exists-' + Date.now()) } });
      const health = await fastify.inject({ method: 'GET', url: '/health' });
      expect(health.statusCode).to.equal(200);
      const config = await fastify.inject({ method: 'GET', url: '/remote-module-config.json' });
      expect(config.statusCode).to.equal(404);
      const page = await fastify.inject({ method: 'GET', url: '/' });
      expect(page.statusCode).to.equal(404);
    });
  });

  describe('remote-module-config.json', () => {
    it('should complete relative url with origin and set CORS header', async () => {
      const root = createBuildDir({ 'remote-module-config.json': { name: 'demo', url: 'static', tpl: '{{url}}', version: '1_2_3' } });
      fastify = await createApp({ options: { root, origin: 'https://demo.example.com/' } });
      const res = await fastify.inject({ method: 'GET', url: '/remote-module-config.json' });
      expect(res.statusCode).to.equal(200);
      expect(res.headers['access-control-allow-origin']).to.equal('*');
      expect(res.json()).to.deep.equal({ name: 'demo', url: 'https://demo.example.com/static', tpl: '{{url}}', version: '1_2_3' });
    });

    it('should keep absolute url and fall back to origin when url is empty', async () => {
      expect(resolveConfigUrl('https://cdn.example.com/app/abc', 'https://demo.example.com')).to.equal('https://cdn.example.com/app/abc');
      expect(resolveConfigUrl('', 'https://demo.example.com')).to.equal('https://demo.example.com');
      expect(resolveConfigUrl('/static/', 'https://demo.example.com')).to.equal('https://demo.example.com/static/');
    });

    it('should pick config file by entry of current env from fastify.config', async () => {
      const root = createBuildDir({
        'remote-module-config.json': { url: 'https://cdn.example.com/local' },
        'remote-module-config-prod.json': { url: 'https://cdn.example.com/prod' }
      });
      fastify = await createApp({ options: { root }, config: { ENV: 'prod', ORIGIN: 'https://demo.example.com' } });
      const res = await fastify.inject({ method: 'GET', url: '/remote-module-config.json' });
      expect(res.json().url).to.equal('https://cdn.example.com/prod');
    });

    it('should follow custom getEntry for landscape specific entries', async () => {
      const root = createBuildDir({ 'remote-module-config-cn-staging.json': { url: 'https://cdn.example.com/cn-staging' } });
      fastify = await createApp({
        options: {
          root,
          getEntry: ({ env, config }) => (env !== 'local' ? `entry-${config.LANDSCAPE}-${env}.html` : 'index.html')
        },
        config: { ENV: 'staging', LANDSCAPE: 'cn' }
      });
      const res = await fastify.inject({ method: 'GET', url: '/remote-module-config.json' });
      expect(res.statusCode).to.equal(200);
      expect(res.json().url).to.equal('https://cdn.example.com/cn-staging');
    });

    it('should map entry file to config file the same way as npm-tools entryHtml', () => {
      expect(getRemoteModuleConfigFile('index.html')).to.equal('remote-module-config.json');
      expect(getRemoteModuleConfigFile('entry.html')).to.equal('remote-module-config.json');
      expect(getRemoteModuleConfigFile('entry-prod.html')).to.equal('remote-module-config-prod.json');
      expect(getRemoteModuleConfigFile('entry-cn-prod.html')).to.equal('remote-module-config-cn-prod.json');
      expect(getRemoteModuleConfigFile('main.html')).to.equal('remote-module-config-main.json');
    });

    it('should not be wrapped by host onSend envelope hooks', async () => {
      const root = createBuildDir({ 'remote-module-config.json': { url: 'https://cdn.example.com/a' } });
      fastify = await createApp({
        options: { root },
        beforeRegister: app => {
          app.addHook('onSend', async (request, reply, payload) => {
            const contentType = String(reply.getHeader('content-type') || '');
            if (typeof payload === 'string' && contentType.includes('application/json')) {
              return JSON.stringify({ code: 0, data: JSON.parse(payload) });
            }
            return payload;
          });
        }
      });
      const res = await fastify.inject({ method: 'GET', url: '/remote-module-config.json' });
      expect(res.json()).to.deep.equal({ url: 'https://cdn.example.com/a' });
    });

    it('should respond 500 when config file is not valid JSON', async () => {
      const root = createBuildDir({ 'remote-module-config.json': '{invalid' });
      fastify = await createApp({ options: { root } });
      const res = await fastify.inject({ method: 'GET', url: '/remote-module-config.json' });
      expect(res.statusCode).to.equal(500);
    });

    it('should not set CORS header when cors is false', async () => {
      const root = createBuildDir({ 'remote-module-config.json': { url: 'https://cdn.example.com/a' } });
      fastify = await createApp({ options: { root, cors: false } });
      const res = await fastify.inject({ method: 'GET', url: '/remote-module-config.json' });
      expect(res.headers['access-control-allow-origin']).to.be.undefined;
    });
  });

  describe('健康检查测试', () => {
    it('should return liveness with package name and version', async () => {
      fastify = await createApp({ options: { root: createBuildDir({}) } });
      const res = await fastify.inject({ method: 'GET', url: '/health' });
      const data = res.json();
      expect(res.statusCode).to.equal(200);
      expect(data.status).to.equal('ok');
      expect(data.name).to.equal('@kne/demo-app');
      expect(data.version).to.equal('1.2.3');
      expect(data.uptime).to.be.a('number');
    });

    it('should be ready when database is reachable', async () => {
      fastify = await createApp({ options: { root: createBuildDir({}) } });
      const res = await fastify.inject({ method: 'GET', url: '/ready' });
      expect(res.statusCode).to.equal(200);
      expect(res.json()).to.deep.equal({ status: 'ok', checks: { database: 'ok' } });
    });

    it('should return 503 when a custom check fails or times out without leaking error detail', async () => {
      fastify = await createApp({
        options: {
          root: createBuildDir({}),
          timeout: 50,
          readyChecks: {
            redis: async () => {
              throw new Error('connect ECONNREFUSED 10.0.0.1:6379');
            },
            slow: () => new Promise(resolve => setTimeout(resolve, 500))
          }
        }
      });
      const res = await fastify.inject({ method: 'GET', url: '/ready' });
      expect(res.statusCode).to.equal(503);
      expect(res.json()).to.deep.equal({ status: 'error', checks: { database: 'ok', redis: 'error', slow: 'timeout' } });
    });
  });

  describe('应用设置测试', () => {
    it('should return runtime info and enabled settings', async () => {
      fastify = await createApp({
        options: {
          root: createBuildDir({}),
          origin: 'https://demo.example.com',
          runtime: { landscape: 'cn' },
          setting: { setting: { systemType: 'saas' } }
        },
        config: { ENV: 'staging' }
      });
      await fastify.setting.services.saveOrCreate({ settingKey: 'siteTitle', settingValue: { zh: '演示系统' } });
      const res = await fastify.inject({ method: 'GET', url: '/app-config.json' });
      expect(res.statusCode).to.equal(200);
      expect(res.headers['access-control-allow-origin']).to.equal('*');
      expect(res.json()).to.deep.equal({
        runtime: { name: '@kne/demo-app', version: '1.2.3', env: 'staging', origin: 'https://demo.example.com', landscape: 'cn' },
        settings: { siteTitle: { zh: '演示系统' }, systemType: 'saas' }
      });
    });

    it('should keep fastify-setting routes under custom prefix', async () => {
      fastify = await createApp({ options: { root: createBuildDir({}), setting: { prefix: '/api/v1/setting', getAuthenticate: () => [] } } });
      const res = await fastify.inject({ method: 'GET', url: '/api/v1/setting/detail' });
      expect(res.statusCode).to.equal(200);
    });

    it('should return settings as null when loading settings fails', async () => {
      fastify = await createApp({ options: { root: createBuildDir({}) } });
      fastify.setting.services.detail = async () => {
        throw new Error('db down');
      };
      const res = await fastify.inject({ method: 'GET', url: '/app-config.json' });
      expect(res.statusCode).to.equal(200);
      expect(res.json().settings).to.equal(null);
      expect(res.json().runtime.env).to.equal('local');
    });
  });

  describe('OpenAPI 文档测试', () => {
    const mockAccount = app => {
      app.decorate('account', {
        authenticate: {
          user: async request => {
            const token = String(request.headers.authorization || '').replace(/^Bearer\s+/i, '');
            if (!token || token === 'invalid' || token === 'service' || token === 'service-no-scope') {
              throw Object.assign(new Error('未登录'), { statusCode: 401 });
            }
            request.userInfo = { id: 'u1' };
          },
          admin: async request => {
            if (request.headers['x-admin'] !== '1') {
              throw Object.assign(new Error('不能执行该操作，需要超级管理员权限'), { statusCode: 403 });
            }
          }
        }
      });
    };

    const registerSwagger = app => {
      app.register(require('@fastify/swagger'), { openapi: { info: { title: 'demo', version: '1.2.3' } } });
      app.register(async instance => {
        instance.get('/api/biz', { schema: { summary: '业务接口' } }, async () => ({ ok: true }));
      });
    };

    it('should return open-api document for a logged-in user', async () => {
      fastify = await createApp({
        options: { root: createBuildDir({}) },
        beforeRegister: app => {
          registerSwagger(app);
          mockAccount(app);
        }
      });
      const res = await fastify.inject({ method: 'GET', url: '/open-api.json', headers: { authorization: 'Bearer user' } });
      expect(res.statusCode).to.equal(200);
      const data = res.json();
      expect(data.openapi).to.be.a('string');
      expect(data.info.title).to.equal('demo');
      expect(data.paths).to.have.property('/api/biz');
      expect(data.paths).to.have.property('/health');
    });

    it('should reject anonymous user', async () => {
      fastify = await createApp({
        options: { root: createBuildDir({}) },
        beforeRegister: app => {
          registerSwagger(app);
          mockAccount(app);
        }
      });
      const res = await fastify.inject({ method: 'GET', url: '/open-api.json' });
      expect(res.statusCode).to.equal(401);
    });

    it('should not register route when host has no account module', async () => {
      fastify = await createApp({ options: { root: createBuildDir({}), static: false }, beforeRegister: registerSwagger });
      const res = await fastify.inject({ method: 'GET', url: '/open-api.json' });
      expect(res.statusCode).to.equal(404);
    });

    it('should not register route when @fastify/swagger is not registered', async () => {
      fastify = await createApp({ options: { root: createBuildDir({}), static: false }, beforeRegister: mockAccount });
      const res = await fastify.inject({ method: 'GET', url: '/open-api.json', headers: { 'x-admin': '1' } });
      expect(res.statusCode).to.equal(404);
    });

    it('should not register route when openApi is false', async () => {
      fastify = await createApp({
        options: { root: createBuildDir({}), static: false, openApi: false },
        beforeRegister: app => {
          registerSwagger(app);
          mockAccount(app);
        }
      });
      const res = await fastify.inject({ method: 'GET', url: '/open-api.json', headers: { 'x-admin': '1' } });
      expect(res.statusCode).to.equal(404);
    });

    describe('OIDC 服务令牌', () => {
      const clientTokenClaim = 'https://idp.example.com/client_token';
      const tokens = {
        service: { [clientTokenClaim]: true, scope: 'open-api:read' },
        'service-no-scope': { [clientTokenClaim]: true, scope: 'user:read' },
        user: { sub: 'u1', scope: 'open-api:read' }
      };
      const mockOidc = app => {
        app.decorate('oidc', {
          options: { runtime: { claims: { clientToken: clientTokenClaim } } },
          verifier: {
            verifyAccessToken: async token => {
              if (!tokens[token]) {
                throw new Error('invalid token');
              }
              return tokens[token];
            }
          }
        });
      };
      const createOidcApp = () =>
        createApp({
          options: { root: createBuildDir({}), static: false },
          beforeRegister: app => {
            registerSwagger(app);
            mockAccount(app);
            mockOidc(app);
          }
        });

      it('should accept client token with open-api:read scope without admin', async () => {
        fastify = await createOidcApp();
        const res = await fastify.inject({ method: 'GET', url: '/open-api.json', headers: { authorization: 'Bearer service' } });
        expect(res.statusCode).to.equal(200);
        expect(res.json().paths).to.have.property('/api/biz');
      });

      it('should accept host-platform client_token claim name mismatch', async () => {
        const hostClaim = 'https://host.example/client_token';
        tokens['service-host-claim'] = { [hostClaim]: true, client_id: 'app-center-docs', sub: 'app-center-docs', scope: 'open-api:read' };
        fastify = await createOidcApp();
        const res = await fastify.inject({
          method: 'GET',
          url: '/open-api.json',
          headers: { authorization: 'Bearer service-host-claim' }
        });
        expect(res.statusCode).to.equal(200);
      });

      it('should accept a user token and reject a client token without scope', async () => {
        fastify = await createOidcApp();
        // 缺 scope 的 client 令牌：403，且不得误入 account.user（避免 bigint: "app-center-docs"）
        tokens['service-no-scope'] = {
          [clientTokenClaim]: true,
          client_id: 'app-center-docs',
          sub: 'app-center-docs',
          scope: 'user:read'
        };
        const noScope = await fastify.inject({
          method: 'GET',
          url: '/open-api.json',
          headers: { authorization: 'Bearer service-no-scope' }
        });
        expect(noScope.statusCode).to.equal(403);
        const invalid = await fastify.inject({ method: 'GET', url: '/open-api.json', headers: { authorization: 'Bearer invalid' } });
        expect(invalid.statusCode).to.equal(401);
        const user = await fastify.inject({ method: 'GET', url: '/open-api.json', headers: { authorization: 'Bearer user' } });
        expect(user.statusCode).to.equal(200);
      });
    });

    it('should use custom path', async () => {
      fastify = await createApp({
        options: { root: createBuildDir({}), static: false, openApi: { path: '/api/v1/open-api.json' } },
        beforeRegister: app => {
          registerSwagger(app);
          mockAccount(app);
        }
      });
      const res = await fastify.inject({ method: 'GET', url: '/api/v1/open-api.json', headers: { authorization: 'Bearer user' } });
      expect(res.statusCode).to.equal(200);
      expect(res.json().paths).to.have.property('/api/biz');
      const old = await fastify.inject({ method: 'GET', url: '/open-api.json', headers: { authorization: 'Bearer user' } });
      expect(old.statusCode).to.equal(404);
    });
  });

  describe('按密钥 scopes 的 OpenAPI 文档', () => {
    const mockAccount = app => {
      app.decorate('account', {
        authenticate: {
          user: async request => {
            const token = String(request.headers.authorization || '').replace(/^Bearer\s+/i, '');
            if (!token) {
              throw Object.assign(new Error('未登录'), { statusCode: 401 });
            }
            request.userInfo = { id: 'u1' };
          },
          admin: async () => {}
        }
      });
    };

    const mockSignature = (app, scopes) => {
      app.decorate('signature', {
        options: {
          getOpenApiParams: request => ({
            appId: request.headers['x-openapi-appid'],
            timestamp: request.headers['x-openapi-timestamp'],
            expire: request.headers['x-openapi-expire'],
            signature: request.headers['x-openapi-signature']
          })
        },
        services: {
          verify: async params => {
            if (params.signature !== 'ok') {
              return { result: false, message: 'Invalid signature' };
            }
            return { result: true, userId: 'u1', scopes };
          }
        }
      });
    };

    const registerSwagger = app => {
      app.register(require('@fastify/swagger'), { openapi: { info: { title: 'demo', version: '1.2.3' } } });
      app.register(async instance => {
        instance.get('/api/biz', { schema: { summary: '业务接口' } }, async () => ({ ok: true }));
        instance.get('/api/secret', { schema: { summary: '受限接口' } }, async () => ({ ok: true }));
      });
    };

    const signed = { 'x-openapi-appid': 'app', 'x-openapi-timestamp': '1', 'x-openapi-expire': '9999999999', 'x-openapi-signature': 'ok' };

    it('should not register when signature plugin is missing', async () => {
      fastify = await createApp({
        options: { root: createBuildDir({}), static: false },
        beforeRegister: app => {
          registerSwagger(app);
          mockAccount(app);
        }
      });
      const res = await fastify.inject({ method: 'GET', url: '/open-api-docs.json', headers: signed });
      expect(res.statusCode).to.equal(404);
    });

    it('should reject invalid signature', async () => {
      fastify = await createApp({
        options: { root: createBuildDir({}), static: false },
        beforeRegister: app => {
          registerSwagger(app);
          mockSignature(app, [{ method: 'GET', path: '/api/biz' }]);
        }
      });
      const res = await fastify.inject({ method: 'GET', url: '/open-api-docs.json' });
      expect(res.statusCode).to.equal(401);
    });

    it('should return empty paths when scopes are empty', async () => {
      fastify = await createApp({
        options: { root: createBuildDir({}), static: false },
        beforeRegister: app => {
          registerSwagger(app);
          mockSignature(app, null);
        }
      });
      const res = await fastify.inject({ method: 'GET', url: '/open-api-docs.json', headers: signed });
      expect(res.statusCode).to.equal(200);
      expect(res.json().paths).to.deep.equal({});
      expect(res.headers['content-type']).to.match(/application\/json/);
    });

    it('should return only scoped method and path', async () => {
      fastify = await createApp({
        options: { root: createBuildDir({}), static: false },
        beforeRegister: app => {
          registerSwagger(app);
          mockSignature(app, [{ method: 'GET', path: '/api/biz' }]);
        }
      });
      const res = await fastify.inject({ method: 'GET', url: '/open-api-docs.json', headers: signed });
      expect(res.statusCode).to.equal(200);
      expect(res.json().paths).to.have.property('/api/biz');
      expect(res.json().paths['/api/biz']).to.have.property('get');
      expect(res.json().paths).to.not.have.property('/api/secret');
      expect(res.json().paths).to.not.have.property('/health');
    });

    it('should keep login open-api.json unchanged', async () => {
      fastify = await createApp({
        options: { root: createBuildDir({}), static: false },
        beforeRegister: app => {
          registerSwagger(app);
          mockAccount(app);
          mockSignature(app, [{ method: 'GET', path: '/api/biz' }]);
        }
      });
      const full = await fastify.inject({ method: 'GET', url: '/open-api.json', headers: { authorization: 'Bearer user' } });
      expect(full.statusCode).to.equal(200);
      expect(full.json().paths).to.have.property('/api/biz');
      expect(full.json().paths).to.have.property('/api/secret');
    });

    it('should support custom path and extra authenticate', async () => {
      fastify = await createApp({
        options: {
          root: createBuildDir({}),
          static: false,
          openApi: {
            scopedDocs: {
              path: '/api/v1/open-api/api-docs.json',
              getAuthenticate: () => [
                async request => {
                  if (request.headers['x-enabled'] !== '1') {
                    throw Object.assign(new Error('secret disabled'), { statusCode: 403 });
                  }
                }
              ]
            }
          }
        },
        beforeRegister: app => {
          registerSwagger(app);
          mockSignature(app, [{ method: 'GET', path: '/api/biz' }]);
        }
      });
      const denied = await fastify.inject({ method: 'GET', url: '/api/v1/open-api/api-docs.json', headers: signed });
      expect(denied.statusCode).to.equal(403);
      const ok = await fastify.inject({
        method: 'GET',
        url: '/api/v1/open-api/api-docs.json',
        headers: Object.assign({ 'x-enabled': '1' }, signed)
      });
      expect(ok.statusCode).to.equal(200);
      expect(ok.json().paths).to.have.property('/api/biz');
      const old = await fastify.inject({ method: 'GET', url: '/open-api-docs.json', headers: signed });
      expect(old.statusCode).to.equal(404);
    });

    it('should not register when scopedDocs is false', async () => {
      fastify = await createApp({
        options: { root: createBuildDir({}), static: false, openApi: { scopedDocs: false } },
        beforeRegister: app => {
          registerSwagger(app);
          mockAccount(app);
          mockSignature(app, null);
        }
      });
      const res = await fastify.inject({ method: 'GET', url: '/open-api-docs.json', headers: signed });
      expect(res.statusCode).to.equal(404);
    });
  });

  describe('前端托管测试', () => {
    const files = {
      'index.html': '<html>local</html>',
      'entry-prod.html': '<html>prod</html>',
      'static/js/main.js': 'console.log(1);'
    };

    const expectHtmlWithEmbed = (body, html) => {
      expect(body).to.contain(html);
      expect(body).to.contain('id="kne-pwa-document-embed"');
    };

    it('should serve entry html, static files and SPA fallback', async () => {
      fastify = await createApp({ options: { root: createBuildDir(files) } });
      const index = await fastify.inject({ method: 'GET', url: '/' });
      expect(index.statusCode).to.equal(200);
      expectHtmlWithEmbed(index.body, '<html>local</html>');
      const asset = await fastify.inject({ method: 'GET', url: '/static/js/main.js' });
      expect(asset.body).to.equal('console.log(1);');
      const route = await fastify.inject({ method: 'GET', url: '/jobs/detail?id=1' });
      expect(route.statusCode).to.equal(200);
      expect(route.headers['content-type']).to.contain('text/html');
      expectHtmlWithEmbed(route.body, '<html>local</html>');
      const post = await fastify.inject({ method: 'POST', url: '/not-exists' });
      expect(post.statusCode).to.equal(404);
    });

    it('should use entry of current env', async () => {
      fastify = await createApp({ options: { root: createBuildDir(files), env: 'prod' } });
      const index = await fastify.inject({ method: 'GET', url: '/' });
      expectHtmlWithEmbed(index.body, '<html>prod</html>');
      const route = await fastify.inject({ method: 'GET', url: '/any/page' });
      expectHtmlWithEmbed(route.body, '<html>prod</html>');
    });

    it('should not serve frontend when static is false', async () => {
      fastify = await createApp({ options: { root: createBuildDir(files), static: false } });
      const index = await fastify.inject({ method: 'GET', url: '/' });
      expect(index.statusCode).to.equal(404);
      const health = await fastify.inject({ method: 'GET', url: '/health' });
      expect(health.statusCode).to.equal(200);
    });

    it('should not register not found handler when fallback is false', async () => {
      fastify = await createApp({
        options: { root: createBuildDir(files), static: { prefix: '/', fallback: false } },
        beforeRegister: app => {
          app.setNotFoundHandler((request, reply) => reply.code(404).send({ custom: true }));
        }
      });
      const res = await fastify.inject({ method: 'GET', url: '/any/page' });
      expect(res.json()).to.deep.equal({ custom: true });
    });

    it('should answer HEAD on SPA fallback', async () => {
      fastify = await createApp({ options: { root: createBuildDir(files) } });
      const res = await fastify.inject({ method: 'HEAD', url: '/jobs/detail' });
      expect(res.statusCode).to.equal(200);
      expect(res.headers['content-type']).to.contain('text/html');
    });

    it('should keep default manifest content type and skip pwa when options are not passed', async () => {
      const html = '<html><head><meta charset="utf-8"></head><body></body></html>';
      fastify = await createApp({ options: { root: createBuildDir({ 'index.html': html, 'manifest.json': { name: 'demo' } }) } });
      const manifest = await fastify.inject({ method: 'GET', url: '/manifest.json' });
      expect(manifest.statusCode).to.equal(200);
      expect(manifest.headers['content-type']).to.contain('application/json');
      const page = await fastify.inject({ method: 'GET', url: '/apps' });
      expect(page.body).to.contain(html.replace('</body></html>', ''));
      expect(page.body).to.contain('id="kne-pwa-document-embed"');
    });

    it('should serve manifestFiles as application/manifest+json and fall back when missing', async () => {
      fastify = await createApp({
        options: {
          root: createBuildDir({ 'index.html': '<html>local</html>', 'manifest.json': { name: 'demo' } }),
          static: { manifestFiles: ['manifest.json', 'manifest-apps.json'] }
        }
      });
      const manifest = await fastify.inject({ method: 'GET', url: '/manifest.json' });
      expect(manifest.headers['content-type']).to.contain('application/manifest+json');
      expect(manifest.json()).to.deep.equal({ name: 'demo' });
      const missing = await fastify.inject({ method: 'GET', url: '/manifest-apps.json' });
      expect(missing.statusCode).to.equal(200);
      expect(missing.body).to.contain('<html>local</html>');
      expect(missing.body).to.contain('id="kne-pwa-document-embed"');
    });

    it('should inject pwa tags into entry html for matched pwa entries', async () => {
      const html =
        '<html><head><meta charset="utf-8"><meta id="pwa-apple-title" name="apple-mobile-web-app-title" content="首页"><link id="pwa-manifest" rel="manifest" href="/manifest.json"></head><body><script>var a = 1;</script></body></html>';
      fastify = await createApp({
        options: {
          root: createBuildDir({ 'index.html': html }),
          pwa: { entries: [{ path: '/apps', manifest: '/manifest-apps.json', icon: '/pwa/apps.png', title: '应用中心' }] }
        }
      });
      const apps = await fastify.inject({ method: 'GET', url: '/apps/detail?id=1' });
      expect(apps.headers['content-type']).to.contain('text/html');
      expect(apps.body).to.contain('href="/manifest-apps.json"');
      expect(apps.body).to.contain('content="应用中心"');
      expect(apps.body).to.contain('<script>var a = 1;</script>');
      expect(apps.body).to.contain('id="kne-pwa-document-embed"');
      const other = await fastify.inject({ method: 'GET', url: '/admin' });
      expect(other.body).to.contain('<script>var a = 1;</script>');
      expect(other.body).to.contain('id="kne-pwa-document-embed"');
    });
  });

  describe('接口文档完整性', () => {
    it('所有路由都有 tags、summary，参数都有用途说明，并声明 200 响应', async () => {
      const routes = [];
      fastify = await createApp({
        options: { root: createBuildDir({}), static: { manifestFiles: ['manifest.json'] } },
        beforeRegister: app => {
          app.addHook('onRoute', route => route.method !== 'HEAD' && routes.push(route));
          app.register(require('@fastify/swagger'), { openapi: { info: { title: 'demo', version: '1.2.3' } } });
          app.decorate('account', { authenticate: { user: async () => {}, admin: async () => {} } });
          app.decorate('signature', { services: { verify: async () => ({ result: true, scopes: [] }) } });
        }
      });
      const missing = [];
      const checkProps = (where, schema) => {
        if (!schema) return;
        if (schema.items) checkProps(`${where}[]`, schema.items);
        [].concat(schema.oneOf || [], schema.anyOf || [], schema).forEach(item => {
          Object.entries(item.properties || {}).forEach(([key, prop]) => {
            if (!prop.description) missing.push(`${where}.${key}`);
            checkProps(`${where}.${key}`, prop);
          });
        });
      };
      // 静态资源与设置接口分别由 @fastify/static、@kne/fastify-setting 注册，不在本仓库维护
      const ownRoutes = routes.filter(route => route.url !== '/*' && !route.url.startsWith('/api/setting'));
      ownRoutes.forEach(route => {
        const { schema = {} } = route;
        const name = `${route.method} ${route.url}`;
        if (!(schema.tags && schema.tags.length)) missing.push(`${name} tags`);
        if (!schema.summary) missing.push(`${name} summary`);
        if (!(schema.response && schema.response[200] && schema.response[200].description)) missing.push(`${name} response`);
        checkProps(`${name} body`, schema.body);
        checkProps(`${name} query`, schema.querystring || schema.query);
        checkProps(`${name} params`, schema.params);
      });
      expect(ownRoutes.map(route => route.url).sort()).to.deep.equal(['/app-config.json', '/health', '/manifest.json', '/open-api-docs.json', '/open-api.json', '/open-menus.json', '/ready', '/remote-module-config.json']);
      expect(missing).to.deep.equal([]);
    });
  });

  describe('菜单 manifest 测试', () => {
    const mockAccount = app => {
      app.decorate('account', {
        authenticate: {
          user: async request => {
            const token = String(request.headers.authorization || '').replace(/^Bearer\s+/i, '');
            if (!token) {
              throw Object.assign(new Error('未登录'), { statusCode: 401 });
            }
            request.userInfo = { id: 'u1' };
          },
          admin: async () => {}
        }
      });
    };
    const manifest = { integration: 'remote', remote: { name: 'demo' }, menus: [{ key: 'home', label: '首页', component: 'Home' }] };
    const menusFile = content => path.join(createBuildDir({ 'menus.json': content }), 'menus.json');

    it('should return manifest from menus.json file', async () => {
      fastify = await createApp({ options: { root: createBuildDir({}), menus: { file: menusFile(manifest) } }, beforeRegister: mockAccount });
      const res = await fastify.inject({ method: 'GET', url: '/open-menus.json', headers: { authorization: 'Bearer user' } });
      expect(res.statusCode).to.equal(200);
      expect(res.json()).to.deep.equal(manifest);
    });

    it('should prefer menus.manifest option, object or function', async () => {
      fastify = await createApp({
        options: { root: createBuildDir({}), menus: { file: menusFile({ menus: [] }), manifest: () => manifest } },
        beforeRegister: mockAccount
      });
      const res = await fastify.inject({ method: 'GET', url: '/open-menus.json', headers: { authorization: 'Bearer user' } });
      expect(res.json()).to.deep.equal(manifest);
    });

    it('should return 404 when menus are not declared', async () => {
      fastify = await createApp({ options: { root: createBuildDir({}), menus: { file: path.join(os.tmpdir(), 'no-such-menus.json') } }, beforeRegister: mockAccount });
      const res = await fastify.inject({ method: 'GET', url: '/open-menus.json', headers: { authorization: 'Bearer user' } });
      expect(res.statusCode).to.equal(404);
    });

    it('should reject anonymous request', async () => {
      fastify = await createApp({ options: { root: createBuildDir({}), menus: { file: menusFile(manifest) } }, beforeRegister: mockAccount });
      const res = await fastify.inject({ method: 'GET', url: '/open-menus.json' });
      expect(res.statusCode).to.equal(401);
    });

    it('should not register route when menus is false', async () => {
      fastify = await createApp({ options: { root: createBuildDir({}), static: false, menus: false }, beforeRegister: mockAccount });
      const res = await fastify.inject({ method: 'GET', url: '/open-menus.json', headers: { authorization: 'Bearer user' } });
      expect(res.statusCode).to.equal(404);
    });
  });
});
