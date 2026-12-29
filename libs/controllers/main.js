const fp = require('fastify-plugin');
const { str, num, any, obj, response, success } = require('../schema/response');
const { filterOpenApiByScopes, authenticateScopedDocs } = require('../utils/open-api-docs');

const TAG_RUNTIME = '应用运行时-运行信息';
const TAG_HEALTH = '应用运行时-健康检查';
const TAG_OPEN_API = '应用运行时-接口文档';
const TAG_MENUS = '应用运行时-菜单';

const readyResult = description =>
  response(description, {
    properties: {
      status: str('总体结果：ok 全部通过，error 有检查未通过'),
      checks: obj('各项检查结果 { [检查名]: ok | error | timeout }；注册了 fastify-sequelize 时包含 database')
    }
  });

module.exports = fp(async (fastify, options) => {
  const { services, utils } = fastify[options.name];
  const cors = options.cors;

  fastify.get(
    '/remote-module-config.json',
    {
      schema: {
        tags: [TAG_RUNTIME],
        summary: '远程组件配置',
        description: '按当前环境的入口 HTML 读取构建产物中的 remote-module-config*.json，url 为空或相对路径时以 origin 补全',
        response: Object.assign(
          success(
            '构建产物中的远程组件配置原文，url 已补全',
            obj('远程组件配置', {
              url: str('远程组件地址（绝对地址）')
            })
          ),
          { 404: response('当前环境没有对应的配置文件', { properties: { message: str('错误信息') } }) }
        )
      }
    },
    async (request, reply) => {
      const config = await services.getRemoteModuleConfig();
      if (!config) {
        return utils.sendJson(reply, { statusCode: 404, data: { message: 'remote-module-config not found' }, cors });
      }
      return utils.sendJson(reply, { data: config, cors });
    }
  );

  fastify.get(
    '/health',
    {
      schema: {
        tags: [TAG_HEALTH],
        summary: '存活检查',
        description: '进程可响应即返回 200，不检查外部依赖',
        response: success('进程存活', {
          properties: {
            status: str('固定为 ok'),
            name: str('应用包名'),
            version: str('应用版本'),
            uptime: num('进程运行时长（秒）')
          }
        })
      }
    },
    async (request, reply) => {
      return utils.sendJson(reply, { data: services.getHealth(), cors });
    }
  );

  fastify.get(
    '/ready',
    {
      schema: {
        tags: [TAG_HEALTH],
        summary: '就绪检查',
        description: '并行执行数据库与自定义就绪检查，全部通过返回 200，否则返回 503',
        response: {
          200: readyResult('全部检查通过'),
          503: readyResult('有检查失败或超时')
        }
      }
    },
    async (request, reply) => {
      const result = await services.checkReady();
      return utils.sendJson(reply, { statusCode: result.status === 'ok' ? 200 : 503, data: result, cors });
    }
  );

  fastify.get(
    '/app-config.json',
    {
      schema: {
        tags: [TAG_RUNTIME],
        summary: '应用设置',
        description: '返回运行信息与 fastify-setting 中已启用的设置项',
        response: success('运行信息与设置项', {
          properties: {
            runtime: obj('运行信息，可由插件 runtime 选项追加字段', {
              name: str('应用包名'),
              version: str('应用版本'),
              env: str('运行环境'),
              origin: str('应用访问地址，未配置为 null')
            }),
            settings: any('fastify-setting 中已启用的设置项，读取失败或超时为 null')
          }
        })
      }
    },
    async (request, reply) => {
      return utils.sendJson(reply, { data: await services.getAppConfig(), cors });
    }
  );

  const registerScopedDocs = () => {
    if (!options.openApi || options.openApi.scopedDocs === false) {
      return;
    }
    if (typeof fastify.swagger !== 'function' || typeof fastify.signature?.services?.verify !== 'function') {
      return;
    }
    const scopedDocs = options.openApi.scopedDocs || {};
    const extra = typeof scopedDocs.getAuthenticate === 'function' ? scopedDocs.getAuthenticate() || [] : [];
    fastify.get(
      scopedDocs.path || '/open-api-docs.json',
      {
        onRequest: [request => authenticateScopedDocs(fastify, request)].concat(extra),
        schema: {
          'x-mcp-deny': true,
          tags: [TAG_OPEN_API],
          summary: '按密钥 scopes 返回 OpenAPI 文档',
          description: '使用 Open API 签名认证。scopes 为空返回空文档；有 scopes 只返回这些 method + path 对应的 OpenAPI。文档路由自身不要求写进 scopes。',
          response: success('按密钥 scopes 裁剪后的 OpenAPI 文档')
        }
      },
      async (request, reply) => {
        return utils.sendJson(reply, { data: filterOpenApiByScopes(fastify.swagger(), request.openApiScopes), cors });
      }
    );
  };

  registerScopedDocs();

  const authenticate = options.openApi && options.openApi.getAuthenticate();
  if (!authenticate || authenticate.length === 0) {
    return;
  }
  if (options.menus) {
    fastify.get(
      options.menus.path,
      {
        onRequest: authenticate,
        schema: {
          tags: [TAG_MENUS],
          summary: '菜单 manifest',
          description: '子应用声明要接入租户端左菜单的菜单（integration、remote、menus），应用中心在部署与同步时拉取；未声明返回 404。鉴权同 open-api.json',
          response: Object.assign(success('菜单 manifest 原文'), { 404: response('没有声明菜单', { properties: { message: str('错误信息') } }) })
        }
      },
      async (request, reply) => {
        const manifest = await services.getMenus();
        if (!manifest) {
          return utils.sendJson(reply, { statusCode: 404, data: { message: 'menus not declared' }, cors });
        }
        return utils.sendJson(reply, { data: manifest, cors });
      }
    );
  }

  if (typeof fastify.swagger !== 'function') {
    fastify.log.warn('app-runtime: open-api disabled, register @fastify/swagger before other routes to enable it');
    return;
  }

  fastify.get(
    options.openApi.path,
    {
      onRequest: authenticate,
      schema: {
        tags: [TAG_OPEN_API],
        summary: 'OpenAPI 文档',
        description: '返回 @fastify/swagger 收集的当前系统 OpenAPI 文档，需要登录；也接受含 open-api:read scope 的服务令牌',
        response: success('OpenAPI 文档')
      }
    },
    async (request, reply) => {
      return utils.sendJson(reply, { data: fastify.swagger(), cors });
    }
  );
});
