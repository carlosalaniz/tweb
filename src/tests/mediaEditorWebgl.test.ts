const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  shader: vi.fn(),
  useShaderMock: false
}));

vi.mock('@components/mediaEditor/utils', () => ({log: {error: vi.fn()}}));
vi.mock('@components/mediaEditor/webgl/loadTexture', () => ({loadTexture: mocks.load}));
vi.mock('@components/mediaEditor/webgl/initShaderProgram', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@components/mediaEditor/webgl/initShaderProgram')>();
  return {
    initShaderProgram: (...args: Parameters<typeof actual.initShaderProgram>) =>
      mocks.useShaderMock ? mocks.shader(...args) : actual.initShaderProgram(...args)
  };
});
vi.mock('@components/mediaEditor/webgl/initBuffers', () => ({initPositionBuffer: vi.fn(), initTextureBuffer: vi.fn()}));

import {initShaderProgram} from '@components/mediaEditor/webgl/initShaderProgram';
import {initWebGL} from '@components/mediaEditor/webgl/initWebGL';
import deferredPromise from '@helpers/cancellablePromise';
import {getMiddleware} from '@helpers/middleware';

describe('initShaderProgram', () => {
  beforeEach(() => {
    mocks.useShaderMock = false;
  });

  test.each(['none', 'context-lost', 'compile', 'link'] as const)('shader initialization handles %s failure without invalid handles or leaked shaders', (failure) => {
    const vertex = {};
    const fragment = {};
    const program = {};
    const gl = {
      VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
      createShader: vi.fn(type => failure === 'context-lost' ? null : type === 1 ? vertex : fragment),
      shaderSource: vi.fn(), compileShader: vi.fn(),
      getShaderParameter: vi.fn(shader => failure !== 'compile' || shader !== vertex),
      getShaderInfoLog: vi.fn(() => 'Compilation failed'),
      createProgram: vi.fn(() => program),
      attachShader: vi.fn(), linkProgram: vi.fn(),
      getProgramParameter: vi.fn(() => failure !== 'link'),
      getProgramInfoLog: vi.fn(() => 'Link failed'),
      deleteShader: vi.fn(), deleteProgram: vi.fn()
    };
    const result = initShaderProgram(gl as unknown as WebGLRenderingContext, 'vertex', 'fragment');
    expect(result).toBe(failure === 'none' ? program : null);
    expect(gl.attachShader).toHaveBeenCalledTimes(failure === 'none' || failure === 'link' ? 2 : 0);
    expect(gl.deleteShader).toHaveBeenCalledTimes(failure === 'context-lost' ? 0 : 2);
    expect(gl.deleteProgram).toHaveBeenCalledTimes(failure === 'link' ? 1 : 0);
  });
});

describe('initWebGL lifecycle', () => {
  beforeEach(() => {
    mocks.useShaderMock = true;
    mocks.load.mockReset();
    mocks.shader.mockReset();
  });

  afterEach(() => {
    mocks.useShaderMock = false;
  });

  test.each(['none', 'closed', 'context-lost'] as const)('WebGL initialization respects %s while media loads', async(interruption) => {
    const middleware = getMiddleware();
    const pending = deferredPromise<any>();
    mocks.load.mockReset().mockReturnValue(pending);
    mocks.shader.mockReset().mockReturnValue({});
    let contextLost = false;
    const gl = {
      isContextLost: vi.fn(() => contextLost),
      getAttribLocation: vi.fn(), getUniformLocation: vi.fn()
    } as unknown as WebGLRenderingContext;
    const task = initWebGL({gl, mediaSrc: 'blob:test', mediaType: 'image', videoTime: 0, middleware: middleware.get()});
    if(interruption === 'closed') middleware.destroy();
    if(interruption === 'context-lost') contextLost = true;
    pending.resolve({texture: {}, media: {width: 100, height: 100}});
    const result = await task;
    expect(mocks.shader).toHaveBeenCalledTimes(interruption === 'none' ? 1 : 0);
    if(interruption === 'none') expect(result!.media).toMatchObject({width: 100, height: 100});
    else expect(result).toBeUndefined();
    middleware.destroy();
  });

  test('a media-load rejection after close does not become an unhandled initialization error', async() => {
    const middleware = getMiddleware();
    const pending = deferredPromise<any>();
    mocks.load.mockReturnValue(pending);
    const gl = {isContextLost: () => false} as WebGLRenderingContext;
    const task = initWebGL({gl, mediaSrc: 'blob:test', mediaType: 'image', videoTime: 0, middleware: middleware.get()});
    middleware.destroy();
    pending.reject(new Error('REVOKED_PREVIEW'));
    await expect(task).resolves.toBeUndefined();
  });
});
