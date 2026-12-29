const { expect } = require('chai');
const { filterOpenApiByScopes } = require('../libs/utils/open-api-docs');

const spec = {
  openapi: '3.0.3',
  info: { title: 'demo', version: '1.0.0' },
  servers: [{ url: 'https://example.com' }],
  components: { schemas: { Foo: { type: 'object' } } },
  paths: {
    '/api/v1/open-api/project/detail': {
      get: { summary: '项目详情' }
    },
    '/api/v1/open-api/project/list': {
      get: { summary: '项目列表' },
      post: { summary: '不应命中 GET scope' }
    },
    '/api/v1/open-api/item/{id}': {
      get: { summary: '路径参数' }
    },
    '/api/v1/admin/client/list': {
      get: { summary: '后台接口' }
    }
  }
};

describe('utils.open-api-docs', () => {
  it('scopes 为空时返回空文档', () => {
    [null, undefined, []].forEach(scopes => {
      expect(filterOpenApiByScopes(spec, scopes)).to.deep.equal({
        openapi: '3.0.3',
        info: { title: 'demo', version: '1.0.0' },
        paths: {}
      });
    });
  });

  it('有 scopes 时只返回规定的 method + path', () => {
    const result = filterOpenApiByScopes(spec, [
      { method: 'get', path: '/api/v1/open-api/project/detail' },
      { method: 'POST', path: '/api/v1/open-api/project/list' }
    ]);

    expect(result.paths).to.deep.equal({
      '/api/v1/open-api/project/detail': {
        get: { summary: '项目详情' }
      },
      '/api/v1/open-api/project/list': {
        post: { summary: '不应命中 GET scope' }
      }
    });
    expect(result.paths['/api/v1/admin/client/list']).to.equal(undefined);
    expect(result.servers).to.deep.equal(spec.servers);
    expect(result.components).to.deep.equal(spec.components);
  });

  it('swagger 的 {id} 与 scopes 的 :id 视为同一路径', () => {
    const result = filterOpenApiByScopes(spec, [{ method: 'GET', path: '/api/v1/open-api/item/:id' }]);

    expect(result.paths).to.deep.equal({
      '/api/v1/open-api/item/{id}': {
        get: { summary: '路径参数' }
      }
    });
  });
});
