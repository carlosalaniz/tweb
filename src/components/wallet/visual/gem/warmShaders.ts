// Compiles the four wallet gem WebGL2 programs with minimal 1-triangle geometry so warmup never builds
// or retains the 2.2 MB vertex mesh in gemAssets().
import {
  GEM_CONTEXT_ATTRIBUTES,
  STONE_VERTEX_FLOATS,
  SPARKLE_VERTEX_FLOATS,
  bindStoneVertexLayout,
  bindSparkleVertexLayout,
  createGemTextTexture,
  DIAMOND_VERTEX,
  DIAMOND_FRAGMENT,
  SPARKLE_VERTEX,
  SPARKLE_FRAGMENT,
  LENS_VERTEX,
  LENS_FRAGMENT
} from '@components/wallet/visual/gem/shaders';
import {STAR_VERTEX, STAR_FRAGMENT} from '@components/wallet/visual/gem/stars';
import {createProgram, getWebGL2Context, loseContext} from '@components/wallet/visual/gl';

export function warmGemShaders(doc: Document) {
  const canvas = doc.createElement('canvas');
  canvas.width = canvas.height = 4;
  let gl: WebGL2RenderingContext;
  try {
    gl = getWebGL2Context(canvas, GEM_CONTEXT_ATTRIBUTES);
  } catch{
    return;
  }

  const programs: WebGLProgram[] = [];
  const buffers: WebGLBuffer[] = [];
  const vaos: WebGLVertexArrayObject[] = [];
  let textTexture: WebGLTexture | null = null;
  try {
    const diamond = createProgram(gl, DIAMOND_VERTEX, DIAMOND_FRAGMENT);
    const sparkle = createProgram(gl, SPARKLE_VERTEX, SPARKLE_FRAGMENT);
    const lens = createProgram(gl, LENS_VERTEX, LENS_FRAGMENT);
    const star = createProgram(gl, STAR_VERTEX, STAR_FRAGMENT);
    programs.push(diamond, sparkle, lens, star);

    const emptyVAO = gl.createVertexArray();
    const stoneVAO = gl.createVertexArray();
    const sparkleVAO = gl.createVertexArray();
    if(!emptyVAO || !stoneVAO || !sparkleVAO) return;
    vaos.push(emptyVAO, stoneVAO, sparkleVAO);

    const stoneBuf = gl.createBuffer();
    const sparkleBuf = gl.createBuffer();
    if(!stoneBuf || !sparkleBuf) return;
    buffers.push(stoneBuf, sparkleBuf);

    gl.bindVertexArray(stoneVAO);
    bindStoneVertexLayout(gl, stoneBuf, new Float32Array(STONE_VERTEX_FLOATS * 3));

    gl.bindVertexArray(sparkleVAO);
    bindSparkleVertexLayout(gl, sparkleBuf, new Float32Array(SPARKLE_VERTEX_FLOATS * 3));

    textTexture = createGemTextTexture(gl);

    gl.viewport(0, 0, 4, 4);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(false);
    gl.useProgram(star);
    gl.bindVertexArray(emptyVAO);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 1);

    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);
    gl.useProgram(diamond);
    gl.bindVertexArray(stoneVAO);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(sparkle);
    gl.bindVertexArray(sparkleVAO);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 3, 1);

    if(textTexture) {
      gl.useProgram(lens);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, textTexture);
      gl.uniform1i(gl.getUniformLocation(lens, 'u_text'), 0);
      gl.uniform1i(gl.getUniformLocation(lens, 'u_count'), 3);
      gl.uniform2f(gl.getUniformLocation(lens, 'u_canvas'), 4, 4);
      gl.uniform1f(gl.getUniformLocation(lens, 'u_pixelRatio'), 1);
      gl.uniform1f(gl.getUniformLocation(lens, 'u_strength'), 0.5);
      gl.uniform1f(gl.getUniformLocation(lens, 'u_textScale'), 1);
      gl.uniform1f(gl.getUniformLocation(lens, 'u_opacity'), 0.3);
      gl.bindVertexArray(emptyVAO);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    gl.bindVertexArray(null);
    // Flush Metal pipeline compilation before teardown drops the GL context.
    gl.finish();
  } catch{} finally {
    if(textTexture) gl.deleteTexture(textTexture);
    for(const vao of vaos) gl.deleteVertexArray(vao);
    for(const buf of buffers) gl.deleteBuffer(buf);
    for(const program of programs) gl.deleteProgram(program);
    loseContext(gl);
  }
}
