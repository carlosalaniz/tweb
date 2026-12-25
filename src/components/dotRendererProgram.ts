export type DotRendererShaderURLs = {
  vertex: string,
  fragment: string
};

export const SPOILER_SHADER_URLS: DotRendererShaderURLs = {
  vertex: 'assets/img/spoiler_vertex.glsl',
  fragment: 'assets/img/spoiler_fragment.glsl'
};

// * a same-origin shader is a few KB; anything slower than this is a stalled request, not a slow one
export const SHADER_FETCH_TIMEOUT = 15000;
export const SPOILER_PARTICLE_STRIDE = 24;
export const SPOILER_TF_VARYINGS = ['outPosition', 'outVelocity', 'outTime', 'outDuration'] as const;

export function compileSpoilerShader(gl: WebGL2RenderingContext, type: number, shaderText: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if(!shader) {
    if(!gl.isContextLost()) {
      throw 'create shader error';
    }
    return null;
  }
  gl.shaderSource(shader, shaderText);
  gl.compileShader(shader);
  if(!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    throw 'compile shader error:\n' + gl.getShaderInfoLog(shader);
  }
  return shader;
}

export function compileSpoilerShaders(
  gl: WebGL2RenderingContext,
  vertexText: string,
  fragmentText: string
): readonly [WebGLShader, WebGLShader] | null {
  const vertexShader = compileSpoilerShader(gl, gl.VERTEX_SHADER, vertexText);
  const fragmentShader = compileSpoilerShader(gl, gl.FRAGMENT_SHADER, fragmentText);
  if(!vertexShader || !fragmentShader) {
    if(vertexShader) gl.deleteShader(vertexShader);
    if(fragmentShader) gl.deleteShader(fragmentShader);
    return null;
  }
  return [vertexShader, fragmentShader] as const;
}

export function createSpoilerBuffers(gl: WebGL2RenderingContext, particlesCount: number): [WebGLBuffer, WebGLBuffer] | null {
  const b0 = gl.createBuffer();
  const b1 = gl.createBuffer();
  if(!b0 || !b1) {
    if(b0) gl.deleteBuffer(b0);
    if(b1) gl.deleteBuffer(b1);
    return null;
  }
  const byteLength = particlesCount * SPOILER_PARTICLE_STRIDE;
  for(const buf of [b0, b1]) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, byteLength, gl.DYNAMIC_DRAW);
  }
  return [b0, b1];
}

export function linkSpoilerProgram(gl: WebGL2RenderingContext, vertexShader: WebGLShader, fragmentShader: WebGLShader): WebGLProgram | null {
  const program = gl.createProgram();
  if(!program) {
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
    if(!gl.isContextLost()) {
      throw 'create program error';
    }
    return null;
  }
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.transformFeedbackVaryings(program, SPOILER_TF_VARYINGS, gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw 'program link error:\n' + gl.getProgramInfoLog(program);
  }
  gl.deleteShader(vertexShader);
  gl.deleteShader(fragmentShader);
  return program;
}

export function drawSpoilerParticles(
  gl: WebGL2RenderingContext,
  inBuffer: WebGLBuffer,
  outBuffer: WebGLBuffer,
  particlesCount: number
) {
  gl.bindBuffer(gl.ARRAY_BUFFER, inBuffer);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, SPOILER_PARTICLE_STRIDE, 0);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, SPOILER_PARTICLE_STRIDE, 8);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(2, 1, gl.FLOAT, false, SPOILER_PARTICLE_STRIDE, 16);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(3, 1, gl.FLOAT, false, SPOILER_PARTICLE_STRIDE, 20);
  gl.enableVertexAttribArray(3);
  gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, outBuffer);
  gl.beginTransformFeedback(gl.POINTS);
  gl.drawArrays(gl.POINTS, 0, particlesCount);
  gl.endTransformFeedback();
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
}
